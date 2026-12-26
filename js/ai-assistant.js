// Lazy-loaded compact AI Assistant drawer for DevTab Phase 6.
// Zero impact on initial homepage load when AI is disabled.
// All model output and user text render strictly via textContent (never innerHTML).
import {
  AI_PROVIDERS, loadAiConfig, saveAiConfig, isAiConfigured,
  loadAiHistory, saveAiHistory, clearAiHistory, sendAiRequest,
} from './ai-service.js';
import { extractTaskDrafts } from './ai-router.js';
import { buildAiContext } from './ai-context.js';
import { localDayKey, dueStatus } from './productivity.js';

const WORKFLOWS = [
  { label: 'Today’s focus', prompt: 'What should I focus on today based on the provided context? Give 3 concrete priorities.' },
  { label: 'Draft task', prompt: 'Convert the following idea into 1–3 structured task drafts:\n' },
  { label: 'Break down task', prompt: 'Break this task into 4–5 small actionable steps (use TASK_DRAFT lines if helpful):\n' },
  { label: 'Project next steps', prompt: 'Suggest practical next steps and missing details for my active projects.' },
  { label: 'Explain code', prompt: 'Explain this code concisely and note any bugs or edge cases:\n```\n\n```' },
  { label: 'Commit message', prompt: 'Write a concise conventional commit message for these changes:\n' },
  { label: 'README draft', prompt: 'Draft a clean README overview (features, setup, usage) for:\n' },
  { label: 'Debug steps', prompt: 'Suggest step-by-step debugging actions for this error:\n' },
];

let panel = null;
let messages = [];
let activeCtrl = null;
let hostCtx = null;

function renderRichText(target, text) {
  target.innerHTML = '';
  const src = String(text || '');
  // Split fenced code blocks ```lang\n...\n``` safely
  const fenceRe = /```([a-z0-9_+-]*)\r?\n([\s\S]*?)```/gi;
  let last = 0;
  let m;
  while ((m = fenceRe.exec(src))) {
    if (m.index > last) appendInlineParagraphs(target, src.slice(last, m.index));
    const wrap = document.createElement('div');
    wrap.className = 'ai-code-wrap';
    const head = document.createElement('div');
    head.className = 'ai-code-head';
    const lang = document.createElement('span');
    lang.textContent = m[1] || 'code';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'ai-copy-btn';
    copy.textContent = 'Copy';
    const codeText = m[2];
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(codeText); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); } catch { /* ignore */ }
    });
    head.append(lang, copy);
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = codeText;
    pre.append(code);
    wrap.append(head, pre);
    target.append(wrap);
    last = fenceRe.lastIndex;
  }
  if (last < src.length) appendInlineParagraphs(target, src.slice(last));
}

function appendInlineParagraphs(target, chunk) {
  const lines = chunk.split(/\r?\n/);
  for (const line of lines) {
    if (/^\s*(?:[-*]\s*)?TASK_DRAFT:/i.test(line)) continue; // rendered as draft cards
    if (!line.trim()) continue;
    const p = document.createElement('p');
    const parts = line.split(/(`[^`]+`)/g);
    for (const part of parts) {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        const c = document.createElement('code');
        c.className = 'ai-inline-code';
        c.textContent = part.slice(1, -1);
        p.append(c);
      } else {
        p.append(document.createTextNode(part));
      }
    }
    target.append(p);
  }
}

function createDraftCard(draft) {
  const card = document.createElement('div');
  card.className = 'ai-draft';
  const info = document.createElement('div');
  info.className = 'ai-draft-info';
  const tag = document.createElement('span');
  tag.className = 'ai-draft-tag';
  tag.textContent = 'Task draft (requires approval)';
  const txt = document.createElement('b');
  txt.textContent = draft.text;
  const meta = [draft.priority && `Priority: ${draft.priority}`, draft.due && `Due: ${draft.due}`].filter(Boolean).join(' · ');
  info.append(tag, txt);
  if (meta) {
    const sm = document.createElement('small');
    sm.textContent = meta;
    info.append(sm);
  }
  const acts = document.createElement('div');
  acts.className = 'ai-draft-acts';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'ai-btn-primary';
  saveBtn.textContent = 'Approve & Save';
  const dropBtn = document.createElement('button');
  dropBtn.type = 'button';
  dropBtn.className = 'ai-btn-ghost';
  dropBtn.textContent = 'Discard';

  saveBtn.addEventListener('click', () => {
    const ok = hostCtx?.approveTaskDraft?.(draft);
    card.innerHTML = '';
    const done = document.createElement('span');
    done.className = 'ai-draft-done';
    done.textContent = ok ? `Saved task: “${draft.text}”` : 'Add a To-do widget first to save tasks.';
    card.append(done);
  });
  dropBtn.addEventListener('click', () => card.remove());
  acts.append(saveBtn, dropBtn);
  card.append(info, acts);
  return card;
}

function ensurePanel() {
  if (panel) return panel;
  panel = document.createElement('aside');
  panel.className = 'ai-drawer';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'SmartTabs AI Assistant');
  panel.hidden = true;
  panel.innerHTML = `
    <header class="ai-head">
      <div class="ai-title-wrap">
        <span class="ai-spark" aria-hidden="true">✦</span>
        <h2>AI Assistant</h2>
        <span class="ai-provider-chip"></span>
      </div>
      <div class="ai-head-acts">
        <button type="button" class="ai-icon-btn ai-clear-btn" title="Clear conversation" aria-label="Clear conversation">Clear</button>
        <button type="button" class="ai-icon-btn ai-cfg-btn" title="AI settings" aria-label="AI settings">⚙</button>
        <button type="button" class="sp-close ai-close-btn" aria-label="Close AI assistant">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
    </header>
    <div class="ai-chips"></div>
    <div class="ai-log" role="log" aria-live="polite"></div>
    <form class="ai-form" autocomplete="off">
      <textarea class="ai-input" rows="2" maxlength="4000" placeholder="Ask SmartTabs AI or paste code… (Ctrl/⌘+Enter to send)" aria-label="AI prompt"></textarea>
      <div class="ai-form-foot">
        <span class="ai-ctx-note"></span>
        <div class="ai-form-btns">
          <button type="button" class="ai-btn-ghost ai-stop-btn" hidden>Stop</button>
          <button type="submit" class="ai-btn-primary ai-send-btn">Send</button>
        </div>
      </div>
    </form>`;
  document.body.append(panel);

  const chipsEl = panel.querySelector('.ai-chips');
  const input = panel.querySelector('.ai-input');
  for (const wf of WORKFLOWS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ai-chip';
    b.textContent = wf.label;
    b.addEventListener('click', () => {
      input.value = wf.prompt;
      input.focus();
    });
    chipsEl.append(b);
  }

  panel.querySelector('.ai-close-btn').addEventListener('click', closeAiAssistant);
  panel.querySelector('.ai-cfg-btn').addEventListener('click', () => {
    closeAiAssistant();
    hostCtx?.openAiSettings?.();
  });
  panel.querySelector('.ai-clear-btn').addEventListener('click', async () => {
    activeCtrl?.abort();
    messages = [];
    if (hostCtx?.getSettings?.().aiKeepHistory) await clearAiHistory();
    renderLog();
  });
  panel.querySelector('.ai-stop-btn').addEventListener('click', () => activeCtrl?.abort());
  panel.querySelector('.ai-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitPrompt(input.value);
  });
  input.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      submitPrompt(input.value);
    }
  });
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeAiAssistant(); }
  });
  return panel;
}

async function paintHeaderAndContext() {
  if (!panel) return;
  const st = hostCtx?.getSettings?.() || {};
  const cfg = await loadAiConfig();
  const chip = panel.querySelector('.ai-provider-chip');
  chip.textContent = isAiConfigured(cfg) ? `${AI_PROVIDERS[cfg.provider].label}` : 'Not configured';
  chip.classList.toggle('ready', isAiConfigured(cfg));

  const shared = [
    st.aiCtxTasks && 'Tasks',
    st.aiCtxProjects && 'Projects',
    st.aiCtxNotes && 'Notes',
    st.aiCtxCalendar && 'Calendar',
  ].filter(Boolean);
  panel.querySelector('.ai-ctx-note').textContent = shared.length
    ? `Sharing: ${shared.join(', ')}`
    : 'Context sharing: Off (prompt only)';
}

function renderLog() {
  if (!panel) return;
  const log = panel.querySelector('.ai-log');
  log.innerHTML = '';
  if (!messages.length) {
    const empty = document.createElement('div');
    empty.className = 'ai-empty';
    const p = document.createElement('p');
    p.textContent = 'Opt-in AI helper for tasks, notes, projects, and code. No data is shared without your consent, and suggestions never overwrite saved data.';
    empty.append(p);
    log.append(empty);
    return;
  }
  for (const m of messages) {
    const bubble = document.createElement('div');
    bubble.className = `ai-msg ai-msg-${m.role}${m.error ? ' is-error' : ''}`;
    if (m.role === 'user') {
      bubble.textContent = m.text;
    } else if (m.draftsOnly && m.drafts?.length) {
      for (const dr of m.drafts) bubble.append(createDraftCard(dr));
    } else {
      renderRichText(bubble, m.text);
      const drafts = m.drafts || extractTaskDrafts(m.text);
      for (const dr of drafts) bubble.append(createDraftCard(dr));
    }
    log.append(bubble);
  }
  log.scrollTop = log.scrollHeight;
}

async function submitPrompt(raw) {
  const prompt = String(raw || '').trim();
  if (!prompt || activeCtrl) return;
  const input = panel.querySelector('.ai-input');
  const sendBtn = panel.querySelector('.ai-send-btn');
  const stopBtn = panel.querySelector('.ai-stop-btn');
  const st = hostCtx?.getSettings?.() || {};

  if (!st.aiEnabled) {
    messages.push({ role: 'assistant', error: true, text: 'AI Assistant is turned off. Enable it in Settings → AI.', at: Date.now() });
    renderLog();
    return;
  }

  messages.push({ role: 'user', text: prompt, at: Date.now() });
  input.value = '';
  renderLog();

  const cfg = await loadAiConfig();
  const contextText = buildAiContext({
    flags: {
      tasks: !!st.aiCtxTasks,
      projects: !!st.aiCtxProjects,
      notes: !!st.aiCtxNotes,
      calendar: !!st.aiCtxCalendar,
    },
    widgets: hostCtx?.getWidgets?.() || [],
    notes: st.aiCtxNotes ? (await hostCtx?.getNotes?.()) || [] : [],
  });

  activeCtrl = new AbortController();
  sendBtn.disabled = true;
  sendBtn.textContent = 'Thinking…';
  stopBtn.hidden = false;

  try {
    const res = await sendAiRequest({ config: cfg, messages, contextText, signal: activeCtrl.signal });
    const nextCfg = { ...cfg, usageTokens: (cfg.usageTokens || 0) + (res.tokens || 0), usageRequests: (cfg.usageRequests || 0) + 1 };
    await saveAiConfig(nextCfg);
    messages.push({ role: 'assistant', text: res.text, at: Date.now() });
    if (st.aiKeepHistory) await saveAiHistory(messages);
  } catch (e) {
    messages.push({ role: 'assistant', error: true, text: e?.message || 'Request failed.', at: Date.now() });
  } finally {
    activeCtrl = null;
    sendBtn.disabled = false;
    sendBtn.textContent = 'Send';
    stopBtn.hidden = true;
    renderLog();
  }
}

export async function openAiAssistant(ctx, opts = {}) {
  hostCtx = ctx;
  ensurePanel();
  if (ctx?.getSettings?.().aiKeepHistory && !messages.length) {
    messages = await loadAiHistory();
  }
  await paintHeaderAndContext();

  if (opts.localCommand === 'tasks' || opts.localCommand === 'overdue') {
    const today = localDayKey();
    const lines = [];
    for (const w of ctx?.getWidgets?.() || []) {
      if (w?.type !== 'todo') continue;
      for (const it of w.data?.items || []) {
        if (!it || it.done) continue;
        const ds = dueStatus(it.due, false, today);
        if (opts.localCommand === 'overdue' && ds !== 'overdue') continue;
        lines.push(`• ${it.text}${it.due ? ` (due ${it.due})` : ''}`);
      }
    }
    messages.push({
      role: 'assistant',
      text: lines.length ? `Local ${opts.localCommand === 'overdue' ? 'overdue' : 'active'} tasks:\n${lines.join('\n')}` : 'No matching local tasks found.',
      at: Date.now(),
    });
  } else if (opts.localCommand === 'projects') {
    const lines = [];
    for (const w of ctx?.getWidgets?.() || []) {
      if (w?.type !== 'projects') continue;
      for (const p of w.data?.projects || []) {
        if (!p?.name) continue;
        lines.push(`• ${p.name} [${p.status}]${p.progress != null ? ` · ${p.progress}%` : ''}`);
      }
    }
    messages.push({
      role: 'assistant',
      text: lines.length ? `Local projects:\n${lines.join('\n')}` : 'No projects added yet. Add the Projects widget from + → Widgets.',
      at: Date.now(),
    });
  } else if (opts.draftTask) {
    messages.push({
      role: 'assistant',
      draftsOnly: true,
      drafts: [{ text: opts.draftTask, priority: '', due: '' }],
      text: '',
      at: Date.now(),
    });
  }

  panel.hidden = false;
  requestAnimationFrame(() => panel.classList.add('in'));
  renderLog();

  if (opts.prompt) {
    const input = panel.querySelector('.ai-input');
    input.value = opts.prompt;
    if (opts.autoSend) submitPrompt(opts.prompt);
    else input.focus();
  } else {
    panel.querySelector('.ai-input').focus();
  }
}

export function closeAiAssistant() {
  if (!panel || panel.hidden) return;
  activeCtrl?.abort();
  panel.classList.remove('in');
  setTimeout(() => { if (panel && !panel.classList.contains('in')) panel.hidden = true; }, 220);
}
