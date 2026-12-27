// Phase 4.5E Multi-Step Agent Orchestrator (Plan -> Execute -> Verify -> Recover).
// Built cleanly on top of agent-tools.js, tool-loop.js, dom-perception.js, and browser-actions.js.
// Security invariants:
// - Keeps MAX_PLAN_STEPS = 6 and MAX_AGENT_TOOL_CALLS = 10 strictly bounded.
// - Instant AbortController cancellation halts execution cleanly.
// - At most 1 automatic fresh page_inspect recovery on STALE_REFERENCE (never skips approval).
// - Fails closed immediately on PERMISSION_DENIED, PROHIBITED_ACTION, and USER_DENIED.
// - Pauses in awaiting_navigation_resume if an approved click causes navigation to a new URL.
// - Zero console.* logging of prompts, page content, URLs, or API keys.
import { parseStructuredToolCall, buildToolSystemPrompt, isBrowserRefusalText } from './tool-loop.js';
import { AGENT_AI_TIMEOUT_MS, buildModelAttemptOrder, isFailoverEligibleError } from './provider-utils.js';
import { isEligibleTabUrl } from './tab-context.js';

export const MAX_PLAN_STEPS = 6;
export const MAX_AGENT_TOOL_CALLS = 10;

export const ORCHESTRATOR_STATES = Object.freeze({
  IDLE: 'idle',
  PLANNING: 'planning',
  EXECUTING: 'executing',
  AWAITING_APPROVAL: 'awaiting_approval',
  AWAITING_NAVIGATION_RESUME: 'awaiting_navigation_resume',
  COMPLETED: 'completed',
  STOPPED: 'stopped',
  ERROR: 'error',
});

const FAIL_CLOSED_CODES = new Set([
  'PERMISSION_DENIED',
  'PROHIBITED_ACTION',
  'USER_DENIED',
  'TAB_NOT_ATTACHED',
  'TAB_DETACHED',
  'INELIGIBLE_TAB',
  'CROSS_TAB_REFERENCE',
  'CROSS_ORIGIN_REFERENCE',
]);

/**
 * Parse an optional structured ```smarttabs-plan JSON block from the planner response.
 */
export function parseAgentPlan(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const fenced = s.match(/```smarttabs-plan\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1].trim() : (s.startsWith('{') && s.endsWith('}') ? s : '');
  if (!raw) return null;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const arr = parsed?.smarttabs_plan?.steps;
  if (!Array.isArray(arr) || !arr.length) return null;
  const steps = arr
    .slice(0, MAX_PLAN_STEPS)
    .map((x, i) => ({
      id: `step_${i + 1}`,
      title: String(typeof x === 'string' ? x : (x?.title || x?.goal || '')).trim().slice(0, 120),
      status: 'pending',
    }))
    .filter((x) => x.title.length > 0);
  return steps.length ? steps : null;
}

function buildPlannerPrompt(registry) {
  return [
    buildToolSystemPrompt(registry),
    '',
    'AGENT TASK MODE:',
    `You may optionally emit a short execution plan first (max ${MAX_PLAN_STEPS} steps) using:`,
    '```smarttabs-plan\n{"smarttabs_plan":{"steps":[{"title":"Inspect page"},{"title":"Summarize key details"}]}}\n```',
    'Then execute one allowlisted tool call per turn using ```smarttabs-tool until ready to answer.',
  ].join('\n');
}

/**
 * Run a bounded Plan -> Execute -> Verify -> Recover agent task.
 */
export async function runAgentTask({
  registry,
  adapter,
  messages,
  systemPrompt = '',
  model,
  fallbackModels = [],
  onFallback = () => {},
  maxSteps = MAX_PLAN_STEPS,
  maxToolCalls = MAX_AGENT_TOOL_CALLS,
  requestApproval = async () => ({ approved: false, approvalToken: '' }),
  confirmNavigationResume = async () => false,
  hasOriginPermission = null,
  onNavigationAutoResume = null,
  onEvent = () => {},
  signal,
  context = {},
}) {
  const stepCap = Math.min(MAX_PLAN_STEPS, Math.max(1, maxSteps));
  const callCap = Math.min(MAX_AGENT_TOOL_CALLS, Math.max(1, maxToolCalls));
  let state = ORCHESTRATOR_STATES.PLANNING;
  let plan = [];
  let activeStepIdx = 0;
  let totalCalls = 0;
  let staleRecoveriesUsed = 0;
  let refusalRetryUsed = false;
  const hasAttachedContext = Boolean(context?.hasAttachedTab || /<untrusted_page_content|ATTACHED PAGE|el_\d+_/i.test(systemPrompt));
  const toolLog = [];
  const working = [...messages];
  const fullSystem = `${systemPrompt}\n\n${buildPlannerPrompt(registry)}`.trim();
  const attemptOrder = buildModelAttemptOrder(model, fallbackModels);
  let activeModel = model;

  async function callWithFailover() {
    const order = attemptOrder.length ? attemptOrder : [activeModel];
    let lastErr = null;
    for (let i = 0; i < order.length; i++) {
      const m = order[i];
      try {
        const r = await adapter.sendMessage({
          messages: working,
          systemPrompt: fullSystem,
          model: m,
          stream: false,
          timeoutMs: AGENT_AI_TIMEOUT_MS,
          signal,
        });
        activeModel = r?.model || m;
        return r;
      } catch (err) {
        lastErr = err;
        const canRetry = !signal?.aborted && i < order.length - 1 && isFailoverEligibleError(err);
        if (!canRetry) throw err;
        try { onFallback({ fromModel: m, toModel: order[i + 1], reason: err?.message || err?.code || 'unavailable' }); } catch { /* ignore */ }
      }
    }
    throw lastErr;
  }

  const emit = (type, extra = {}) => {
    try { onEvent({ type, state, plan: plan.map((p) => ({ ...p })), ...extra }); } catch { /* ignore UI listener errors */ }
  };

  const checkAbort = () => {
    if (signal?.aborted) {
      state = ORCHESTRATOR_STATES.STOPPED;
      emit('task_finished', { reason: 'CANCELLED' });
      const err = new Error('Agent task cancelled by user.');
      err.code = 'CANCELLED';
      err.name = 'AbortError';
      throw err;
    }
  };

  const markStep = (idx, status) => {
    if (plan[idx]) plan[idx].status = status;
  };

  try {
    checkAbort();
    emit('plan_started');

    for (let turn = 0; turn <= callCap + 1; turn++) {
      checkAbort();
      if (totalCalls >= callCap) {
        state = ORCHESTRATOR_STATES.STOPPED;
        emit('task_finished', { reason: 'TOOL_LIMIT_REACHED' });
        return {
          text: `Stopped after reaching the safety limit of ${callCap} tool calls for this task.`,
          state,
          plan,
          toolLog,
          stoppedOnLimit: true,
        };
      }

      const res = await callWithFailover();
      checkAbort();

      // Accept an initial plan envelope once
      if (!plan.length) {
        const parsedPlan = parseAgentPlan(res.text);
        if (parsedPlan) {
          plan = parsedPlan.slice(0, stepCap);
          state = ORCHESTRATOR_STATES.EXECUTING;
          emit('plan_created', { steps: plan.length });
          working.push({ role: 'assistant', text: res.text });
          working.push({ role: 'user', text: 'Plan recorded. Begin step 1 now.' });
          continue;
        }
      }

      const call = parseStructuredToolCall(res.text);
      if (!call) {
        if (hasAttachedContext && !refusalRetryUsed && isBrowserRefusalText(res.text)) {
          refusalRetryUsed = true;
          working.push({ role: 'assistant', text: res.text });
          working.push({
            role: 'user',
            text: 'CORRECTION: You DO have live SmartTabs browser tools attached right now. Do NOT refuse. Respond ONLY with a valid ```smarttabs-tool JSON block calling `page_click` (with the matching `el_...` ref shown above) or `page_inspect` now.',
          });
          continue;
        }
        if (plan[activeStepIdx] && plan[activeStepIdx].status === 'running') {
          markStep(activeStepIdx, 'done');
        }
        for (const p of plan) {
          if (p.status === 'pending' || p.status === 'running') p.status = 'done';
        }
        state = ORCHESTRATOR_STATES.COMPLETED;
        emit('task_finished', { reason: 'COMPLETED' });
        return { text: res.text, tokens: res.tokens || 0, model: res.model || activeModel, state, plan, toolLog, stoppedOnLimit: false };
      }

      if (!plan.length) {
        plan = [{ id: 'step_1', title: `Run ${call.name}`, status: 'pending' }];
        emit('plan_created', { steps: 1 });
      }
      if (activeStepIdx < plan.length) {
        markStep(activeStepIdx, 'running');
        state = ORCHESTRATOR_STATES.EXECUTING;
        emit('step_started', { stepId: plan[activeStepIdx].id, tool: call.name });
      }

      totalCalls += 1;
      const pre = await registry.invoke(call.name, call.arguments, { approved: false, context });
      let outcome = pre;

      if (pre.needsConfirmation) {
        state = ORCHESTRATOR_STATES.AWAITING_APPROVAL;
        const approvalReq = {
          name: call.name,
          mode: pre.mode,
          riskCategory: pre.riskCategory || '',
          summary: pre.summary,
          args: pre.args,
          preview: pre.preview || null,
          approvalContext: pre.approvalContext || null,
        };
        emit('approval_required', approvalReq);
        const decision = await requestApproval(approvalReq);
        checkAbort();
        const isApproved = decision === true || (decision && typeof decision === 'object' && decision.approved === true);
        const approvalToken = (decision && typeof decision === 'object' && typeof decision.approvalToken === 'string')
          ? decision.approvalToken
          : '';
        if (!isApproved) {
          outcome = { ok: false, tool: call.name, error: { code: 'USER_DENIED', message: 'Action denied by user.' } };
          markStep(activeStepIdx, 'denied');
          state = ORCHESTRATOR_STATES.STOPPED;
          toolLog.push({ call, outcome });
          emit('step_completed', { stepId: plan[activeStepIdx]?.id, tool: call.name, outcome });
          emit('task_finished', { reason: 'USER_DENIED' });
          return { text: 'Action denied by user. Task stopped safely.', state, plan, toolLog, stoppedOnError: 'USER_DENIED' };
        }
        state = ORCHESTRATOR_STATES.EXECUTING;
        outcome = await registry.invoke(call.name, call.arguments, { approved: true, approvalToken, context });
      }

      // Safe single automatic recovery on STALE_REFERENCE (never skips approval!)
      if (!outcome.ok && outcome.error?.code === 'STALE_REFERENCE' && staleRecoveriesUsed < 1 && registry.has('page_inspect')) {
        staleRecoveriesUsed += 1;
        const tabIdArg = typeof call.arguments?.tabId === 'number' ? { tabId: call.arguments.tabId } : {};
        const reinspect = await registry.invoke('page_inspect', tabIdArg, { context });
        if (!reinspect.ok && FAIL_CLOSED_CODES.has(reinspect.error?.code)) {
          markStep(activeStepIdx, 'failed');
          state = ORCHESTRATOR_STATES.STOPPED;
          toolLog.push({ call, outcome }, { call: { name: 'page_inspect', arguments: tabIdArg }, outcome: reinspect });
          emit('task_finished', { reason: reinspect.error.code });
          return { text: reinspect.error.message || 'Recovery blocked by permission policy.', state, plan, toolLog, stoppedOnError: reinspect.error.code };
        }
        if (reinspect.ok) {
          markStep(activeStepIdx, 'recovered');
          emit('step_recovered', { stepId: plan[activeStepIdx]?.id, tool: call.name, message: 'Re-inspected stale page context once; fresh approval required to retry action.' });
          toolLog.push({ call, outcome }, { call: { name: 'page_inspect', arguments: tabIdArg }, outcome: reinspect });
          working.push({ role: 'assistant', text: res.text });
          working.push({
            role: 'user',
            text: `Previous reference was stale so SmartTabs re-inspected the page once.\n<tool_result name="page_inspect">${JSON.stringify(reinspect)}</tool_result>\nSelect updated element references and propose the next step cleanly (user approval will be requested again).`,
          });
          activeStepIdx = Math.min(plan.length - 1, activeStepIdx + 1);
          continue;
        }
      }

      toolLog.push({ call, outcome });

      // Fail closed immediately on permission/prohibited/detached errors (zero retries)
      if (!outcome.ok && FAIL_CLOSED_CODES.has(outcome.error?.code)) {
        markStep(activeStepIdx, 'failed');
        state = ORCHESTRATOR_STATES.STOPPED;
        emit('step_completed', { stepId: plan[activeStepIdx]?.id, tool: call.name, outcome });
        emit('task_finished', { reason: outcome.error.code });
        return {
          text: outcome.error.message || `Stopped safely: ${outcome.error.code}.`,
          state,
          plan,
          toolLog,
          stoppedOnError: outcome.error.code,
        };
      }

      // Navigation-aware checkpoint:
      // - Blocked/ineligible hosts (e.g. Spotify, chrome://, file://) fail closed immediately.
      // - Same-origin or already-permitted navigations clear stale refs and auto-resume.
      // - Unpermitted cross-origin navigations pause safely for user confirmation.
      if (outcome.ok && call.name === 'page_click' && outcome.data?.navigated) {
        const urlAfter = String(outcome.data.urlAfter || '');
        const originAfter = String(outcome.data.originAfter || (() => { try { return new URL(urlAfter).origin; } catch { return ''; } })());
        const originBefore = String(outcome.data.originBefore || context?.origin || '');
        const navTabId = typeof outcome.data.tabId === 'number' ? outcome.data.tabId : call.arguments?.tabId;

        if (!urlAfter || !isEligibleTabUrl(urlAfter)) {
          markStep(activeStepIdx, 'failed');
          state = ORCHESTRATOR_STATES.STOPPED;
          emit('step_completed', { stepId: plan[activeStepIdx]?.id, tool: call.name, outcome });
          emit('task_finished', { reason: 'INELIGIBLE_TAB' });
          return {
            text: 'Navigation moved to a blocked or ineligible URL. Stopped safely.',
            state,
            plan,
            toolLog,
            stoppedOnError: 'INELIGIBLE_TAB',
          };
        }

        const sameOrigin = Boolean(outcome.data.sameOrigin === true || (originBefore && originAfter && originAfter === originBefore));
        let hasPerm = sameOrigin;
        if (!sameOrigin && originAfter && typeof hasOriginPermission === 'function') {
          try { hasPerm = Boolean(await hasOriginPermission(originAfter)); } catch { hasPerm = false; }
        }

        if (sameOrigin || hasPerm) {
          if (typeof onNavigationAutoResume === 'function') {
            await onNavigationAutoResume({ tabId: navTabId, urlAfter, originAfter, sameOrigin });
            checkAbort();
          }
          const shortDest = (() => {
            try {
              const u = new URL(urlAfter);
              return `${u.hostname}${u.pathname}`.slice(0, 64);
            } catch {
              return urlAfter.slice(0, 64);
            }
          })();
          state = ORCHESTRATOR_STATES.EXECUTING;
          emit('navigation_resumed', {
            tabId: navTabId,
            urlAfter,
            originAfter,
            sameOrigin,
            message: `Navigated to ${shortDest} — cleared old refs & continuing`,
          });
        } else {
          markStep(activeStepIdx, 'done');
          state = ORCHESTRATOR_STATES.AWAITING_NAVIGATION_RESUME;
          const navInfo = { tabId: navTabId, urlAfter, originAfter, needsPermission: true };
          emit('navigation_paused', navInfo);
          const resume = Boolean(await confirmNavigationResume(navInfo));
          checkAbort();
          if (!resume) {
            state = ORCHESTRATOR_STATES.STOPPED;
            emit('task_finished', { reason: 'NAVIGATION_PAUSED_BY_USER' });
            return {
              text: 'Paused after cross-origin navigation. Grant access or re-inspect the new page when ready to continue.',
              state,
              plan,
              toolLog,
              pausedOnNavigation: true,
            };
          }
          state = ORCHESTRATOR_STATES.EXECUTING;
        }
      }

      markStep(activeStepIdx, outcome.ok ? 'done' : 'failed');
      emit('step_completed', { stepId: plan[activeStepIdx]?.id, tool: call.name, outcome });
      if (activeStepIdx < plan.length - 1) activeStepIdx += 1;

      working.push({ role: 'assistant', text: res.text });
      working.push({
        role: 'user',
        text: `<tool_result name="${call.name}">${JSON.stringify(outcome)}</tool_result>\nContinue with the next step or provide the final concise answer.`,
      });
    }

    state = ORCHESTRATOR_STATES.STOPPED;
    emit('task_finished', { reason: 'TOOL_LIMIT_REACHED' });
    return {
      text: `Stopped after reaching the safety limit of ${callCap} tool calls for this task.`,
      state,
      plan,
      toolLog,
      stoppedOnLimit: true,
    };
  } catch (err) {
    if (err?.code === 'CANCELLED' || err?.name === 'AbortError') throw err;
    state = ORCHESTRATOR_STATES.ERROR;
    emit('task_finished', { reason: 'ERROR', message: String(err?.message || 'Task failed.').slice(0, 180) });
    throw err;
  }
}
