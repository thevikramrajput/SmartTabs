// SmartTabs Native Chrome Side Panel controller (Phase 4.5B + 4.5C + 4.5D).
// - Local session conversation ONLY (no persistent cross-session memory, no backend sync).
// - Zero automatic LLM calls, zero background scraping, zero autonomous browser workflows.
// - Explicit Tab Picker requests optional `tabs` permission only when clicked (0 tabs by default).
// - Allowlisted widget tools & safe browser actions pause for one-time contextual approval.
// - Safe textContent / fenced-code rendering ONLY (never executes HTML from model or page output).
import {
  AI_PROVIDERS_KEY,
  AI_ACTIVE_PROVIDER_KEY,
  SYSTEM_PROMPT,
  deleteAiThread,
  isAiConfigured,
  loadAiProviders,
  loadAiThreads,
  saveAiThread,
  setActiveAiProvider,
  toPublicProviderSummary,
  upsertAiProvider,
} from './ai-service.js';
import {
  canAutoApproveAction,
  canOfferSessionTrust,
  createApprovalRegistry,
  createSessionTrustStore,
} from './ai/action-risk.js';
import { registerBrowserActionTools, resolveInstantOpenCommand, waitForTabLoad } from './ai/browser-actions.js';
import { createElementRefStore, formatPerceptionForModel } from './ai/dom-perception.js';
import { runAgentTask } from './ai/orchestrator.js';
import { createProviderAdapter } from './ai/provider-registry.js';
import { renderSafeMarkdown } from './ai/safe-markdown.js';
import { createStreamingChatController } from './ai/streaming-chat.js';
import {
  MAX_SELECTED_TABS,
  buildSelectedTabsContext,
  ensureOptionalTabsPermission,
  ensureTabOriginPermission,
  extractTabSnapshot,
  isEligibleTabUrl,
  listEligibleBrowserTabs,
  redactTabErrorMessage,
  requestOriginPermissionNow,
  upsertAttachedTab,
} from './ai/tab-context.js';
import { runBoundedToolTurn } from './ai/tool-loop.js';
import { applyTheme, watchSystemTheme } from './theme.js';
import { attachRubberBand, attachSpotlight } from './motion.js';
import { createWidgetToolRegistry } from './ai/widget-tools.js';

const $ = (id) => document.getElementById(id);

const statusEl = $('providerStatus');
const providerSelect = $('providerSelect');
const modelSelect = $('modelSelect');
const modelBadge = $('modelBadge');
const threadsBtn = $('threadsBtn');
const threadsPanel = $('threadsPanel');
const threadsCloseBtn = $('threadsCloseBtn');
const threadsList = $('threadsList');
const pickTabsBtn = $('pickTabsBtn');
const inspectPageBtn = $('inspectPageBtn');
const toolsToggle = $('toolsToggle');
const agentModeToggle = $('agentModeToggle');
const autoApproveToggle = $('autoApproveToggle');
const sharedTabsBar = $('sharedTabsBar');
const sharedTabsList = $('sharedTabsList');
const clearTabsBtn = $('clearTabsBtn');
const sessionTrustBar = $('sessionTrustBar');
const sessionTrustList = $('sessionTrustList');
const revokeAllTrustBtn = $('revokeAllTrustBtn');
const pageInspectPanel = $('pageInspectPanel');
const inspectTitle = $('inspectTitle');
const inspectStatus = $('inspectStatus');
const inspectMeta = $('inspectMeta');
const toggleElementsBtn = $('toggleElementsBtn');
const refreshInspectBtn = $('refreshInspectBtn');
const inspectElementsList = $('inspectElementsList');
const agentPlanPanel = $('agentPlanPanel');
const agentPlanState = $('agentPlanState');
const agentPlanList = $('agentPlanList');
const quickChips = $('quickChips');
const chipCompare = $('chipCompare');
const messagesEl = $('messages');
const emptyState = $('emptyState');
const emptySetupCard = $('emptySetupCard');
const emptyReadyHint = $('emptyReadyHint');
const emptySettingsBtn = $('emptySettingsBtn');
const errorBanner = $('errorBanner');
const promptInput = $('promptInput');
const sendBtn = $('sendBtn');
const stopBtn = $('stopBtn');
const newChatBtn = $('newChatBtn');
const clearChatBtn = $('clearChatBtn');
const settingsBtn = $('settingsBtn');
const confirmModal = $('confirmModal');
const confirmCancel = $('confirmCancel');
const confirmOk = $('confirmOk');
const tabPickerModal = $('tabPickerModal');
const tabPickerError = $('tabPickerError');
const tabPickerList = $('tabPickerList');
const tabPickerCancel = $('tabPickerCancel');
const tabPickerApply = $('tabPickerApply');
const toolApprovalModal = $('toolApprovalModal');
const toolApprovalTitle = $('toolApprovalTitle');
const toolApprovalBadge = $('toolApprovalBadge');
const toolApprovalSummary = $('toolApprovalSummary');
const toolApprovalToolName = $('toolApprovalToolName');
const toolApprovalPreview = $('toolApprovalPreview');
const toolApprovalArgs = $('toolApprovalArgs');
const toolApprovalDeny = $('toolApprovalDeny');
const toolApprovalAllowSession = $('toolApprovalAllowSession');
const toolApprovalApprove = $('toolApprovalApprove');
const navResumeModal = $('navResumeModal');
const navResumeText = $('navResumeText');
const navResumeStop = $('navResumeStop');
const navResumeContinue = $('navResumeContinue');
const composerMeta = $('composerMeta');

const chatCtrl = createStreamingChatController();
const toolRegistry = createWidgetToolRegistry();
const refStore = createElementRefStore();
const approvalStore = createApprovalRegistry();
const sessionTrustedOrigins = createSessionTrustStore(); // Strictly in-memory only (cleared on panel close / revoke)
const auditTrail = []; // Non-sensitive action audit entries (session memory only)

let providers = [];
let activeProviderId = '';
let threads = [];
let conversationId = makeConvId();
let messages = []; // Active session only
let selectedTabs = []; // Explicitly attached or agent-opened tabs: { id, title, origin, url, snapshot, agentOpened?, permissionPending? }
let cachedDockApps = []; // Cached synchronously so user-gesture checks happen BEFORE any async storage await
let defaultTargetTabId = null; // Most recently opened/selected attached tab (used when LLM omits tabId)
let availableTabs = []; // Last queried tabs while picker is open
let latestInspectionTabId = null;
let inspectionStatusLabel = 'FRESH'; // FRESH | STALE | DETACHED
let activeToolAbort = null;
let pendingApprovalResolve = null;
let pendingApprovalContext = null;
let pendingNavResumeResolve = null;
let pendingNavResumeContext = null;

function getAttachedTab(requestedTabId) {
  if (!selectedTabs.length) return null;
  if (typeof requestedTabId === 'number') {
    return selectedTabs.find((t) => t.id === requestedTabId) || null;
  }
  if (typeof defaultTargetTabId === 'number') {
    const def = selectedTabs.find((t) => t.id === defaultTargetTabId);
    if (def) return def;
  }
  return selectedTabs[selectedTabs.length - 1];
}

async function attachAgentOpenedTab(tabInfo, { fromAsyncTurn = false } = {}) {
  if (!tabInfo || typeof tabInfo.id !== 'number' || !isEligibleTabUrl(tabInfo.url)) {
    return { attached: false, permissionGranted: false };
  }
  let hasPerm = false;
  if (typeof tabInfo.permissionGranted === 'boolean') {
    hasPerm = tabInfo.permissionGranted;
  } else {
    hasPerm = await ensureTabOriginPermission(tabInfo.origin, { request: false }).catch(() => false);
  }
  let snapshot = { title: tabInfo.title || tabInfo.origin, url: tabInfo.url, origin: tabInfo.origin, headings: [], text: '' };
  if (hasPerm) {
    try {
      const snap = await extractTabSnapshot(tabInfo.id, { permsApi: globalThis.chrome?.permissions, origin: tabInfo.origin });
      if (snap) snapshot = snap;
    } catch { /* fallback to minimal snapshot until next inspect */ }
  }
  const entry = {
    id: tabInfo.id,
    title: snapshot.title || tabInfo.title || tabInfo.origin,
    origin: tabInfo.origin,
    url: tabInfo.url,
    snapshot,
    agentOpened: true,
    permissionGranted: Boolean(hasPerm),
    permissionPending: !hasPerm,
  };
  const { tabs, evictedTabIds, attached } = upsertAttachedTab(selectedTabs, entry, MAX_SELECTED_TABS);
  if (!attached) return { attached: false, permissionGranted: hasPerm };
  for (const oldId of evictedTabIds) {
    refStore.invalidateTab(oldId);
    if (latestInspectionTabId === oldId) latestInspectionTabId = null;
  }
  selectedTabs = tabs;
  defaultTargetTabId = entry.id;
  if (hasPerm) latestInspectionTabId = entry.id;
  renderSharedTabs();
  if (!hasPerm && fromAsyncTurn) {
    showPendingOriginGrantCard(entry);
  }
  return { attached: true, permissionGranted: hasPerm };
}

function showPendingOriginGrantCard(tab) {
  const host = (() => { try { return new URL(tab.origin).hostname; } catch { return tab.origin; } })();
  messages.push({ role: 'permission', tabId: tab.id, origin: tab.origin, host });
  renderAllMessages();
}

function grantTabOriginAndRefresh(tabId, origin) {
  // MUST invoke chrome.permissions.request synchronously on line 1 (zero awaits before it!)
  const permPromise = requestOriginPermissionNow(origin);
  return permPromise.then(async (granted) => {
    if (!granted) {
      showError(`Access to ${origin} was not granted.`);
      const target = selectedTabs.find((t) => t.id === tabId);
      if (target && !messages.some((m) => m.role === 'permission' && m.origin === origin)) {
        showPendingOriginGrantCard(target);
      }
      return false;
    }
    const target = selectedTabs.find((t) => t.id === tabId);
    if (target) {
      target.permissionGranted = true;
      target.permissionPending = false;
      try {
        const snap = await extractTabSnapshot(target.id, { permsApi: globalThis.chrome?.permissions, origin: target.origin });
        if (snap) {
          target.snapshot = snap;
          target.title = snap.title || target.title;
        }
      } catch { /* ignore */ }
      defaultTargetTabId = target.id;
      latestInspectionTabId = target.id;
    }
    messages = messages.filter((m) => !(m.role === 'permission' && m.origin === origin));
    showError('');
    renderSharedTabs();
    renderAllMessages();
    return true;
  });
}

function refreshTabPermissionStates() {
  for (const tab of selectedTabs) {
    ensureTabOriginPermission(tab.origin, { request: false })
      .then((has) => {
        const changed = tab.permissionGranted !== has || tab.permissionPending !== !has;
        tab.permissionGranted = has;
        tab.permissionPending = !has;
        if (changed) renderSharedTabs();
      })
      .catch(() => {});
  }
}

registerBrowserActionTools({
  registry: toolRegistry,
  refStore,
  approvalStore,
  getAttachedTab,
  getAllAttachedTabs: () => [...selectedTabs],
  checkOriginPermission: (origin) => ensureTabOriginPermission(origin, { request: false }),
  onTabOpened: (tabInfo) => attachAgentOpenedTab(tabInfo, { fromAsyncTurn: Boolean(activeToolAbort) }),
  onAuditEvent: (entry) => {
    auditTrail.push(entry);
    if (auditTrail.length > 50) auditTrail.shift();
  },
});

function makeConvId() {
  return `conv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function activeProvider() {
  return providers.find((p) => p.id === activeProviderId) || null;
}

function isAnyRunning() {
  return chatCtrl.isRunning() || Boolean(activeToolAbort);
}

function showError(msg) {
  errorBanner.textContent = msg || '';
  errorBanner.hidden = !msg;
}

function renderSafeContent(target, text) {
  renderSafeMarkdown(target, text);
}

function formatPreviewJson(value) {
  try {
    const s = JSON.stringify(value, null, 2);
    return s.length > 900 ? `${s.slice(0, 900)}\n…` : s;
  } catch {
    return String(value ?? '');
  }
}

function createToolCardNode(event) {
  const status = String(event?.status || 'running');
  const card = document.createElement('details');
  card.className = `sp-tool-card is-${status.replace(/[^a-z0-9_]/gi, '')}`;
  if (status === 'error' || status === 'denied' || status === 'awaiting_approval') {
    card.open = true;
  }

  const head = document.createElement('summary');
  head.className = 'sp-tool-card-head';
  const name = document.createElement('span');
  name.className = 'sp-tool-card-name';
  name.textContent = String(event?.name || 'tool');
  const badge = document.createElement('span');
  badge.className = 'sp-tool-status';
  badge.textContent = status.replace(/_/g, ' ');
  head.append(name, badge);
  card.append(head);

  const summaryText = event?.summary || event?.message || event?.error?.message || event?.outcome?.error?.message || '';
  if (summaryText) {
    const sum = document.createElement('p');
    sum.className = 'sp-tool-card-summary';
    sum.textContent = String(summaryText);
    card.append(sum);
  }

  const detail = event?.outcome?.ok
    ? event.outcome.data
    : (event?.outcome?.error || event?.error || event?.args || null);
  if (detail && Object.keys(detail).length > 0) {
    const pre = document.createElement('pre');
    pre.className = 'sp-tool-card-pre';
    pre.textContent = formatPreviewJson(detail);
    card.append(pre);
  }
  return card;
}

function createMessageNode(msg) {
  if (msg.role === 'tool') {
    return { art: createToolCardNode(msg.event), body: null };
  }
  if (msg.role === 'permission') {
    const card = document.createElement('div');
    card.className = 'sp-perm-card';
    const note = document.createElement('span');
    note.textContent = `Tab opened on ${msg.host}. Grant single-origin access so SmartTabs can inspect it.`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sp-btn sp-btn-primary sp-btn-sm';
    btn.textContent = `Allow access to ${msg.host} & continue`;
    btn.addEventListener('click', async () => {
      await grantTabOriginAndRefresh(msg.tabId, msg.origin);
    });
    card.append(note, btn);
    return { art: card, body: null };
  }
  const art = document.createElement('article');
  art.className = `sp-msg ${msg.role}${msg.streaming ? ' is-streaming' : ''}`;
  const head = document.createElement('div');
  head.className = 'sp-msg-head';
  const role = document.createElement('span');
  role.className = 'sp-msg-role';
  role.textContent = msg.role === 'user' ? 'You' : (msg.model ? `Assistant · ${msg.model}` : 'Assistant');
  head.append(role);
  if (msg.role === 'assistant' && msg.text) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'sp-copy-btn';
    copy.textContent = 'Copy';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(msg.text || '');
        copy.textContent = 'Copied';
        setTimeout(() => { copy.textContent = 'Copy'; }, 1200);
      } catch { /* ignore */ }
    });
    head.append(copy);
  }
  const body = document.createElement('div');
  renderSafeContent(body, msg.text || '');
  art.append(head, body);
  return { art, body };
}

function renderPlanPanel(state, plan) {
  if (!Array.isArray(plan) || !plan.length) {
    agentPlanPanel.hidden = true;
    return;
  }
  agentPlanPanel.hidden = false;
  agentPlanState.textContent = String(state || 'executing').replace(/_/g, ' ');
  agentPlanList.replaceChildren();
  for (const step of plan) {
    const li = document.createElement('li');
    li.className = `sp-plan-step is-${String(step.status || 'pending')}`;
    li.textContent = `${step.title} (${step.status || 'pending'})`;
    agentPlanList.append(li);
  }
}

function renderThreadsList() {
  threadsList.replaceChildren();
  if (!threads.length) {
    const empty = document.createElement('div');
    empty.className = 'sp-picker-empty';
    empty.textContent = 'No saved local chats yet.';
    threadsList.append(empty);
    return;
  }
  for (const t of threads) {
    const row = document.createElement('div');
    row.className = 'sp-thread-row';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = `sp-thread-open${t.id === conversationId ? ' is-active' : ''}`;
    open.textContent = t.title || 'Conversation';
    open.addEventListener('click', () => {
      stopActiveRequests();
      conversationId = t.id;
      messages = (t.messages || []).map((m) => ({ ...m }));
      agentPlanPanel.hidden = true;
      threadsPanel.hidden = true;
      threadsBtn.setAttribute('aria-expanded', 'false');
      renderAllMessages();
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'sp-thread-del';
    del.textContent = '×';
    del.setAttribute('aria-label', `Delete thread ${t.title || 'conversation'}`);
    del.addEventListener('click', async () => {
      threads = await deleteAiThread(t.id);
      if (t.id === conversationId) startNewConversation();
      renderThreadsList();
    });
    row.append(open, del);
    threadsList.append(row);
  }
}

async function persistActiveThread() {
  const clean = messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.text);
  if (!clean.length) return;
  threads = await saveAiThread({ id: conversationId, messages: clean });
  if (!threadsPanel.hidden) renderThreadsList();
}

function resolveNavResume(resume, { permPromise = null } = {}) {
  navResumeModal.hidden = true;
  const ctx = pendingNavResumeContext;
  pendingNavResumeContext = null;
  if (pendingNavResumeResolve) {
    const fn = pendingNavResumeResolve;
    pendingNavResumeResolve = null;
    if (!resume) {
      fn(false);
      return;
    }
    if (permPromise) {
      permPromise
        .then((granted) => {
          if (!granted) {
            showError(`Host permission not granted for ${ctx?.originAfter || 'the new origin'}.`);
            fn(false);
            return;
          }
          if (typeof ctx?.tabId === 'number') {
            const tab = selectedTabs.find((t) => t.id === ctx.tabId);
            if (tab) {
              tab.origin = ctx.originAfter || tab.origin;
              tab.permissionGranted = true;
              tab.permissionPending = false;
              renderSharedTabs();
            }
          }
          fn(true);
        })
        .catch(() => fn(false));
      return;
    }
    fn(true);
  }
}

function askNavigationResume({ urlAfter, originAfter, tabId, needsPermission }) {
  resolveNavResume(false);
  navResumeText.textContent = needsPermission && originAfter
    ? `The previous action navigated to ${urlAfter || originAfter} (a new origin without access yet). Old element references were cleared. Grant access and continue?`
    : `The previous action navigated to ${urlAfter || 'a new page'}. Old element references were cleared. Continue?`;
  navResumeModal.hidden = false;
  pendingNavResumeContext = { urlAfter, originAfter, tabId, needsPermission: Boolean(needsPermission) };
  navResumeStop.focus();
  return new Promise((resolve) => {
    pendingNavResumeResolve = resolve;
  });
}

function renderAllMessages() {
  messagesEl.replaceChildren();
  if (!messages.length) {
    messagesEl.append(emptyState);
    return;
  }
  for (const m of messages) {
    messagesEl.append(createMessageNode(m).art);
  }
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function renderInspectionPanel() {
  if (latestInspectionTabId === null) {
    pageInspectPanel.hidden = true;
    return;
  }
  const rec = refStore.getInspection(latestInspectionTabId);
  if (!rec) {
    pageInspectPanel.hidden = inspectionStatusLabel === 'FRESH';
    inspectTitle.textContent = 'Page inspection invalidated';
    inspectStatus.textContent = inspectionStatusLabel;
    inspectStatus.className = `sp-inspect-status is-${inspectionStatusLabel.toLowerCase()}`;
    inspectMeta.textContent = 'Tab navigated, changed, or detached. Click Re-inspect to refresh.';
    inspectElementsList.replaceChildren();
    inspectElementsList.hidden = true;
    toggleElementsBtn.textContent = 'Show elements';
    toggleElementsBtn.setAttribute('aria-expanded', 'false');
    return;
  }

  const effectiveState = rec.stale ? 'STALE' : inspectionStatusLabel;
  pageInspectPanel.hidden = false;
  inspectTitle.textContent = rec.title || rec.origin;
  inspectStatus.textContent = effectiveState;
  inspectStatus.className = `sp-inspect-status is-${effectiveState.toLowerCase()}`;
  inspectMeta.textContent = `${rec.sanitizedUrl} · ${rec.elements.length} element(s) · ${rec.forms.length} form(s)`;

  inspectElementsList.replaceChildren();
  for (const el of rec.elements) {
    const row = document.createElement('div');
    row.className = 'sp-el-row';
    const top = document.createElement('div');
    top.className = 'sp-el-top';
    const refSpan = document.createElement('span');
    refSpan.className = 'sp-el-ref';
    refSpan.textContent = el.ref;
    const pill = document.createElement('span');
    const riskKey = String(el.riskCategory || 'PROHIBITED').toLowerCase();
    pill.className = `sp-risk-pill is-${riskKey}`;
    pill.textContent = el.riskCategory || 'PROHIBITED';
    top.append(refSpan, pill);
    const desc = document.createElement('span');
    desc.className = 'sp-el-desc';
    desc.textContent = `${el.tag}${el.type ? `[${el.type}]` : ''} · ${el.label || el.ariaLabel || el.text || el.tag}`;
    const flags = [];
    if (el.disabled) flags.push('disabled');
    if (el.readOnly) flags.push('read-only');
    if (el.sensitive) flags.push('sensitive-redacted');
    if (el.isSubmitControl) flags.push('submit-blocked');
    if (el.isExternalLink) flags.push('external');
    const sub = document.createElement('span');
    sub.className = 'sp-el-sub';
    sub.textContent = [el.href || el.role, flags.join(', ')].filter(Boolean).join(' · ');
    row.append(top, desc, sub);
    inspectElementsList.append(row);
  }
}

function renderSharedTabs() {
  sharedTabsList.replaceChildren();
  const hasTabs = selectedTabs.length > 0;
  inspectPageBtn.disabled = !hasTabs;
  if (!hasTabs) {
    inspectPageBtn.dataset.disabledReason = 'Attach a tab first to inspect page elements';
    inspectPageBtn.title = 'Attach a tab first to inspect page elements';
  } else {
    delete inspectPageBtn.dataset.disabledReason;
    inspectPageBtn.title = 'Inspect visible interactive elements on the active attached tab';
  }
  if (chipCompare) {
    const canCompare = selectedTabs.length >= 2;
    chipCompare.disabled = !canCompare;
    if (!canCompare) {
      chipCompare.dataset.disabledReason = 'Attach at least 2 tabs to compare them';
      chipCompare.title = 'Attach at least 2 tabs to compare them';
    } else {
      delete chipCompare.dataset.disabledReason;
      chipCompare.title = 'Compare the attached tabs side by side';
    }
  }
  if (!selectedTabs.length) {
    sharedTabsBar.hidden = true;
    pickTabsBtn.textContent = 'Attach tabs';
    defaultTargetTabId = null;
    latestInspectionTabId = null;
    refStore.clear();
    approvalStore.clear();
    renderInspectionPanel();
    return;
  }
  sharedTabsBar.hidden = false;
  pickTabsBtn.textContent = `Attach tabs (${selectedTabs.length})`;
  for (const tab of selectedTabs) {
    const chip = document.createElement('span');
    chip.className = `sp-tab-chip${tab.permissionPending ? ' is-pending' : ''}`;
    chip.title = `${tab.title} — ${tab.origin}${tab.permissionPending ? ' (click Grant access to inspect)' : ''}`;
    const label = document.createElement('span');
    label.className = 'sp-tab-chip-label';
    label.textContent = tab.title || tab.origin;
    chip.append(label);
    if (tab.permissionPending) {
      const grantBtn = document.createElement('button');
      grantBtn.type = 'button';
      grantBtn.className = 'sp-tab-chip-grant';
      grantBtn.textContent = 'Grant access';
      grantBtn.addEventListener('click', () => {
        grantTabOriginAndRefresh(tab.id, tab.origin);
      });
      chip.append(grantBtn);
    }
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'sp-tab-chip-rm';
    rm.textContent = '×';
    rm.setAttribute('aria-label', `Remove tab ${tab.title || tab.origin}`);
    rm.addEventListener('click', () => {
      selectedTabs = selectedTabs.filter((t) => t.id !== tab.id);
      refStore.invalidateTab(tab.id);
      if (defaultTargetTabId === tab.id) {
        defaultTargetTabId = selectedTabs[selectedTabs.length - 1]?.id ?? null;
      }
      if (latestInspectionTabId === tab.id) {
        latestInspectionTabId = defaultTargetTabId;
        inspectionStatusLabel = 'STALE';
      }
      renderSharedTabs();
      renderInspectionPanel();
    });
    chip.append(rm);
    sharedTabsList.append(chip);
  }
}

function appendPreviewRow(parent, k, v) {
  const row = document.createElement('div');
  row.className = 'sp-approval-preview-row';
  const keyEl = document.createElement('span');
  keyEl.className = 'sp-approval-preview-k';
  keyEl.textContent = k;
  const valEl = document.createElement('span');
  valEl.className = 'sp-approval-preview-v';
  valEl.textContent = String(v ?? '');
  row.append(keyEl, valEl);
  parent.append(row);
}

function renderSessionTrustBar() {
  if (!sessionTrustBar || !sessionTrustList) return;
  const origins = sessionTrustedOrigins.list();
  sessionTrustList.replaceChildren();
  if (!origins.length) {
    sessionTrustBar.hidden = true;
    return;
  }
  sessionTrustBar.hidden = false;
  for (const origin of origins) {
    const host = (() => { try { return new URL(origin).hostname; } catch { return origin; } })();
    const chip = document.createElement('span');
    chip.className = 'sp-trust-chip';
    chip.title = `Session trust active for ${origin} (cleared when Side Panel closes)`;
    const txt = document.createElement('span');
    txt.textContent = `Trusted: ${host}`;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'sp-trust-chip-rm';
    rm.textContent = '×';
    rm.setAttribute('aria-label', `Revoke session trust for ${host}`);
    rm.addEventListener('click', () => {
      sessionTrustedOrigins.delete(origin);
      renderSessionTrustBar();
    });
    chip.append(txt, rm);
    sessionTrustList.append(chip);
  }
}

function resolvePendingApproval(approved, { trustOriginForSession = false } = {}) {
  toolApprovalModal.hidden = true;
  const ctx = pendingApprovalContext;
  pendingApprovalContext = null;
  if (pendingApprovalResolve) {
    const fn = pendingApprovalResolve;
    pendingApprovalResolve = null;
    if (approved) {
      if (trustOriginForSession && ctx?.origin) {
        sessionTrustedOrigins.add(ctx.origin);
        renderSessionTrustBar();
      }
      const approvalToken = ctx ? approvalStore.issue(ctx) : '';
      fn({ approved: true, approvalToken });
    } else {
      fn({ approved: false, approvalToken: '' });
    }
  }
}

function requestToolApproval(req) {
  const { name, mode, riskCategory, summary, args, preview, approvalContext } = req;
  if (canAutoApproveAction(req, {
    sessionTrustedOrigins,
    autoSafeMode: Boolean(autoApproveToggle?.checked),
    agentMode: Boolean(agentModeToggle?.checked),
  })) {
    const approvalToken = approvalContext ? approvalStore.issue(approvalContext) : '';
    auditTrail.push({
      ts: Date.now(),
      tool: name,
      origin: approvalContext?.origin || preview?.origin || '',
      riskCategory: riskCategory || '',
      status: 'auto_approved',
    });
    if (auditTrail.length > 50) auditTrail.shift();
    return Promise.resolve({ approved: true, approvalToken });
  }

  resolvePendingApproval(false);
  const isDelete = mode === 'delete';
  const effRisk = riskCategory || (isDelete ? 'DELETE' : 'MODERATE');
  const riskClass = effRisk === 'LOW' ? 'is-low' : isDelete ? 'is-delete' : effRisk === 'HIGH' ? 'is-high' : 'is-moderate';
  toolApprovalTitle.textContent = isDelete
    ? 'Confirm permanent deletion?'
    : preview ? `Approve: ${preview.actionType}?` : 'Approve action?';
  toolApprovalBadge.textContent = effRisk;
  toolApprovalBadge.className = `sp-approval-badge ${riskClass}`;
  toolApprovalSummary.textContent = String(summary || `Run ${name}`);
  toolApprovalToolName.textContent = `Tool: ${name}`;

  toolApprovalPreview.replaceChildren();
  if (preview && typeof preview === 'object') {
    toolApprovalPreview.hidden = false;
    if (preview.origin) appendPreviewRow(toolApprovalPreview, 'Origin', `${preview.origin} (tab ${preview.tabId ?? '?'})`);
    if (preview.element) {
      appendPreviewRow(toolApprovalPreview, 'Target', `${preview.element.tag} [${preview.element.ref}] ${preview.element.label || ''}`);
    }
    if (preview.intendedValue !== undefined) appendPreviewRow(toolApprovalPreview, 'Value', preview.intendedValue);
    if (Array.isArray(preview.fields)) {
      for (const f of preview.fields) {
        appendPreviewRow(toolApprovalPreview, f.label || f.ref, `${f.value} (${f.type})`);
      }
    }
    if (preview.effect) appendPreviewRow(toolApprovalPreview, 'Effect', preview.effect);
  } else {
    toolApprovalPreview.hidden = true;
  }

  if (toolApprovalAllowSession) {
    const offerTrust = canOfferSessionTrust(req);
    toolApprovalAllowSession.hidden = !offerTrust;
    if (offerTrust) {
      const origin = String(approvalContext?.origin || preview?.origin || '');
      const host = (() => { try { return new URL(origin).hostname; } catch { return origin; } })();
      toolApprovalAllowSession.textContent = `Allow on ${host} (session)`;
    }
  }

  toolApprovalArgs.textContent = formatPreviewJson(args || {});
  toolApprovalApprove.textContent = isDelete ? 'Delete' : 'Approve once';
  toolApprovalApprove.className = `sp-btn ${isDelete ? 'sp-btn-danger' : 'sp-btn-primary'}`;
  toolApprovalModal.hidden = false;
  pendingApprovalContext = approvalContext || null;
  // Safe default: ALWAYS focus Deny so accidental Enter never triggers mutations
  toolApprovalDeny.focus();

  return new Promise((resolve) => {
    pendingApprovalResolve = resolve;
  });
}

function handleInspectAttachedTab() {
  const target = getAttachedTab();
  if (!target) {
    showError('Attach an eligible tab first using "Attach tabs".');
    return;
  }
  // Synchronous MV3 user-gesture permission request BEFORE any await!
  const permPromise = target.permissionGranted === true
    ? Promise.resolve(true)
    : requestOriginPermissionNow(target.origin);
  showError('');
  inspectPageBtn.disabled = true;
  return permPromise.then(async (granted) => {
    try {
      if (!granted) {
        target.permissionGranted = false;
        target.permissionPending = true;
        renderSharedTabs();
        if (!messages.some((m) => m.role === 'permission' && m.origin === target.origin)) {
          showPendingOriginGrantCard(target);
        }
        showError(`Host permission not granted for ${target.origin}. Click "Grant access" on the tab chip.`);
        return;
      }
      target.permissionGranted = true;
      target.permissionPending = false;
      renderSharedTabs();
      const out = await toolRegistry.invoke('page_inspect', { tabId: target.id });
      if (!out.ok) {
        latestInspectionTabId = target.id;
        inspectionStatusLabel = out.error?.code === 'TAB_DETACHED' ? 'DETACHED' : 'STALE';
        renderInspectionPanel();
        if (out.error?.code === 'PERMISSION_DENIED') {
          target.permissionGranted = false;
          target.permissionPending = true;
          renderSharedTabs();
          if (!messages.some((m) => m.role === 'permission' && m.origin === target.origin)) {
            showPendingOriginGrantCard(target);
          }
        }
        showError(out.error?.message || 'Page inspection failed.');
        return;
      }
      latestInspectionTabId = out.data.tabId;
      inspectionStatusLabel = 'FRESH';
      renderInspectionPanel();
    } catch (err) {
      showError(String(err?.message || 'Page inspection failed.'));
    } finally {
      inspectPageBtn.disabled = !selectedTabs.length;
    }
  });
}

function stopActiveRequests() {
  chatCtrl.stop();
  resolvePendingApproval(false);
  resolveNavResume(false);
  if (activeToolAbort) {
    activeToolAbort.abort();
    activeToolAbort = null;
  }
}

function setRunning(running, label = 'Streaming…') {
  const configured = isAiConfigured(activeProvider());
  sendBtn.disabled = running || !configured;
  if (running) {
    sendBtn.dataset.disabledReason = 'Wait for the current response to finish or click Stop';
    sendBtn.title = sendBtn.dataset.disabledReason;
  } else if (!configured) {
    sendBtn.dataset.disabledReason = 'Configure a provider in Settings → AI to send messages';
    sendBtn.title = sendBtn.dataset.disabledReason;
  } else {
    delete sendBtn.dataset.disabledReason;
    sendBtn.title = 'Send message (Enter)';
  }
  stopBtn.hidden = !running;
  composerMeta.textContent = running ? label : 'Local session only';
}

function syncEmptyState(hasConfigured) {
  if (emptySetupCard) emptySetupCard.hidden = hasConfigured;
  if (emptyReadyHint) emptyReadyHint.hidden = !hasConfigured;
}

function syncProviderUi() {
  providerSelect.replaceChildren();
  if (!providers.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No providers configured';
    providerSelect.append(opt);
    providerSelect.disabled = true;
    if (modelSelect) modelSelect.hidden = true;
    modelBadge.textContent = '';
    modelBadge.hidden = true;
    statusEl.textContent = 'Configure a provider in Settings → AI';
    sendBtn.disabled = true;
    sendBtn.dataset.disabledReason = 'Configure a provider in Settings → AI to send messages';
    sendBtn.title = sendBtn.dataset.disabledReason;
    syncEmptyState(false);
    return;
  }

  providerSelect.disabled = false;
  for (const p of providers) {
    const summary = toPublicProviderSummary(p);
    const opt = document.createElement('option');
    opt.value = summary.id;
    opt.textContent = summary.label;
    providerSelect.append(opt);
  }
  providerSelect.value = activeProviderId;
  const cur = activeProvider();
  const sum = toPublicProviderSummary(cur);
  syncEmptyState(Boolean(sum?.configured));
  modelBadge.textContent = sum?.model || '';
  modelBadge.hidden = !sum?.model;
  // Optional compact model quick-switcher when provider already lists known model(s)
  const modelChoices = Array.isArray(cur?.models) && cur.models.length > 1 ? cur.models : null;
  if (modelSelect) {
    if (modelChoices) {
      modelSelect.replaceChildren();
      for (const m of modelChoices.slice(0, 30)) {
        const opt = document.createElement('option');
        opt.value = String(m);
        opt.textContent = String(m);
        modelSelect.append(opt);
      }
      modelSelect.value = cur.model || modelChoices[0];
      modelSelect.hidden = false;
      modelBadge.hidden = true;
    } else {
      modelSelect.hidden = true;
    }
  }
  statusEl.textContent = sum?.configured
    ? `${sum.label}${sum.model ? ` · ${sum.model}` : ''}`
    : `${sum?.label || 'Provider'} needs setup`;
  setRunning(isAnyRunning());
}

async function refreshProviders() {
  const loaded = await loadAiProviders();
  providers = loaded.providers;
  activeProviderId = loaded.activeProviderId;
  syncProviderUi();
}

function startNewConversation() {
  stopActiveRequests();
  conversationId = makeConvId();
  messages = [];
  agentPlanPanel.hidden = true;
  showError('');
  setRunning(false);
  renderAllMessages();
  promptInput.focus();
}

async function openTabPicker() {
  tabPickerError.hidden = true;
  tabPickerError.textContent = '';
  tabPickerList.replaceChildren();
  tabPickerModal.hidden = false;

  const granted = await ensureOptionalTabsPermission({ request: true });
  if (!granted) {
    tabPickerApply.disabled = true;
    tabPickerError.textContent = 'Optional "tabs" permission was not granted. No browser tabs were read.';
    tabPickerError.hidden = false;
    return;
  }

  try {
    availableTabs = await listEligibleBrowserTabs();
  } catch (err) {
    tabPickerApply.disabled = true;
    tabPickerError.textContent = String(err?.message || 'Could not list open tabs.');
    tabPickerError.hidden = false;
    return;
  }

  if (!availableTabs.length) {
    tabPickerApply.disabled = true;
    const empty = document.createElement('div');
    empty.className = 'sp-picker-empty';
    empty.textContent = 'No eligible http/https tabs found.';
    tabPickerList.append(empty);
    return;
  }

  tabPickerApply.disabled = false;
  const currentIds = new Set(selectedTabs.map((t) => t.id));
  for (const tab of availableTabs) {
    const row = document.createElement('label');
    row.className = 'sp-picker-item';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = String(tab.id);
    cb.checked = currentIds.has(tab.id);
    cb.addEventListener('change', () => {
      const checkedCount = tabPickerList.querySelectorAll('input:checked').length;
      if (checkedCount > MAX_SELECTED_TABS) {
        cb.checked = false;
        tabPickerError.textContent = `You can attach up to ${MAX_SELECTED_TABS} tabs at a time.`;
        tabPickerError.hidden = false;
      } else {
        tabPickerError.hidden = true;
      }
    });
    const meta = document.createElement('span');
    meta.className = 'sp-picker-meta';
    const t = document.createElement('span');
    t.className = 'sp-picker-title';
    t.textContent = tab.title || tab.origin;
    const o = document.createElement('span');
    o.className = 'sp-picker-origin';
    o.textContent = tab.origin;
    meta.append(t, o);
    row.append(cb, meta);
    tabPickerList.append(row);
  }
}

function applyTabPickerSelection() {
  const checkedIds = [...tabPickerList.querySelectorAll('input:checked')]
    .map((el) => Number(el.value))
    .slice(0, MAX_SELECTED_TABS);

  const prevById = new Map(selectedTabs.map((t) => [t.id, t]));
  const availById = new Map(availableTabs.map((t) => [t.id, t]));

  // Kick off ALL single-origin permission requests SYNCHRONOUSLY before ANY await (MV3 gesture rule!)
  const permPromises = new Map();
  for (const id of checkedIds) {
    if (prevById.has(id)) continue;
    const meta = availById.get(id);
    if (meta?.origin) {
      permPromises.set(id, requestOriginPermissionNow(meta.origin));
    }
  }

  return (async () => {
    const next = [];
    const failures = [];
    for (const id of checkedIds) {
      if (prevById.has(id)) {
        next.push(prevById.get(id));
        continue;
      }
      const meta = availById.get(id);
      if (!meta) continue;
      try {
        const originAllowed = await (permPromises.get(id) || Promise.resolve(false));
        if (!originAllowed) {
          failures.push(`${meta.origin || 'tab'}: host permission denied (click Grant access or Attach tabs to retry)`);
          next.push({ ...meta, snapshot: { title: meta.title || meta.origin, url: meta.url, origin: meta.origin, headings: [], text: '' }, permissionGranted: false, permissionPending: true });
          continue;
        }
        const snapshot = await extractTabSnapshot(id, { permsApi: globalThis.chrome?.permissions, origin: meta.origin });
        next.push({ ...meta, snapshot, permissionGranted: true, permissionPending: false });
      } catch (err) {
        failures.push(`${meta.origin || 'tab'}: ${redactTabErrorMessage(err?.message || 'unreadable')}`);
      }
    }

    selectedTabs = next;
    defaultTargetTabId = next.length ? next[next.length - 1].id : null;
    renderSharedTabs();
    if (failures.length) {
      showError(`Some tabs could not be read: ${failures.join('; ')}`);
    }
    tabPickerModal.hidden = true;
    pickTabsBtn.focus();
  })();
}

async function refreshDockAppsCache() {
  try {
    const got = await chrome?.storage?.local?.get?.('state');
    const profiles = got?.state?.profiles;
    if (!Array.isArray(profiles)) { cachedDockApps = []; return; }
    const activeId = got?.state?.activeProfile;
    const active = profiles.find((p) => p?.id === activeId) || profiles[0];
    cachedDockApps = [
      ...(Array.isArray(active?.apps) ? active.apps : []),
      ...profiles.flatMap((p) => (p === active || !Array.isArray(p?.apps) ? [] : p.apps)),
    ];
  } catch {
    cachedDockApps = [];
  }
}

const PAGE_INTERACTION_INTENT_RE = /\b(click|play|open|watch|video|videos|search|fill|type|scroll|select|tap|press|hit|next|pause|start|submit|button|link|page|tab|read|extract|find|inspect|list|2nd|second|1st|first|3rd|third)\b/i;

function handleSend() {
  const text = promptInput.value.trim();
  if (!text) return;

  // CRITICAL (Chrome MV3 user gesture): invoke chrome.permissions.request SYNCHRONOUSLY before ANY await!
  const quickOpen = resolveInstantOpenCommand(text, { apps: cachedDockApps });
  let quickPermPromise = null;
  if (quickOpen && !quickOpen.blocked) {
    let targetOrigin = '';
    try { targetOrigin = new URL(quickOpen.url).origin; } catch { /* ignore */ }
    if (targetOrigin) quickPermPromise = requestOriginPermissionNow(targetOrigin);
  }
  const activeTabSync = getAttachedTab();
  const pendingTabPermPromise = (!quickOpen && activeTabSync && activeTabSync.permissionGranted === false)
    ? requestOriginPermissionNow(activeTabSync.origin)
    : null;

  return (async () => {
    if (quickOpen) {
      showError('');
      promptInput.value = '';
      messages.push({ role: 'user', text });
      if (quickOpen.blocked) {
        messages.push({ role: 'assistant', text: quickOpen.reason, model: 'SmartTabs' });
        renderAllMessages();
        await persistActiveThread();
        return;
      }
      const permGranted = quickPermPromise ? Boolean(await quickPermPromise) : false;
      const out = await toolRegistry.invoke(
        'browser_open_url',
        { url: quickOpen.url, label: quickOpen.label },
        { context: { permissionGranted: permGranted } }
      );
      if (out.ok) {
        const attachNote = out.data?.autoAttached
          ? (permGranted ? ' · attached & ready for follow-up' : ' · attached (grant access to inspect)')
          : '';
        messages.push({ role: 'tool', event: { name: 'browser_open_url', status: 'done', summary: `Opened ${quickOpen.label}${attachNote}`, outcome: out } });
        messages.push({ role: 'assistant', text: `Opened **${quickOpen.label}** (${quickOpen.url})${attachNote}`, model: 'SmartTabs' });
      } else {
        messages.push({ role: 'assistant', text: out.error?.message || `Could not open ${quickOpen.label}.`, model: 'SmartTabs' });
      }
      renderAllMessages();
      await persistActiveThread();
      return;
    }

    if (pendingTabPermPromise && activeTabSync) {
      const granted = Boolean(await pendingTabPermPromise);
      activeTabSync.permissionGranted = granted;
      activeTabSync.permissionPending = !granted;
      if (granted) {
        messages = messages.filter((m) => !(m.role === 'permission' && m.origin === activeTabSync.origin));
      } else if (!messages.some((m) => m.role === 'permission' && m.origin === activeTabSync.origin)) {
        showPendingOriginGrantCard(activeTabSync);
      }
      renderSharedTabs();
    }

    // Unify Agent + Tools: Agent ALWAYS implies Tools and routes through orchestrator.js
    const isAgent = Boolean(agentModeToggle.checked);
    if (isAgent && !toolsToggle.checked) toolsToggle.checked = true;
    const useTools = Boolean(toolsToggle.checked || isAgent);

    const prov = activeProvider();
    if (!isAiConfigured(prov)) {
      showError('Configure an AI provider in Settings → AI before sending.');
      return;
    }
    showError('');
    promptInput.value = '';

    const myConvId = conversationId;
    const priorChat = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .concat([{ role: 'user', text }])
      .slice(-12);

    messages.push({ role: 'user', text });

    // Auto-inspect active attached tab (<30s freshness) before Turn 1 so LLM sees live element refs immediately!
    let latestInsp = latestInspectionTabId !== null ? refStore.getInspection(latestInspectionTabId) : null;
    const activeTab = getAttachedTab();
    const isFresh = Boolean(latestInsp && !latestInsp.stale && (Date.now() - (latestInsp.createdAt || 0) < 30_000));
    if (useTools && activeTab && activeTab.permissionGranted === true && PAGE_INTERACTION_INTENT_RE.test(text) && !isFresh) {
      try {
        const autoOut = await toolRegistry.invoke('page_inspect', { tabId: activeTab.id });
        if (autoOut.ok) {
          latestInspectionTabId = autoOut.data.tabId;
          inspectionStatusLabel = 'FRESH';
          latestInsp = refStore.getInspection(autoOut.data.tabId);
          renderInspectionPanel();
          messages.push({ role: 'tool', event: { name: 'page_inspect', status: 'done', summary: `Auto-inspected ${activeTab.title || activeTab.origin}`, outcome: autoOut } });
        } else if (autoOut.error?.code === 'PERMISSION_DENIED') {
          activeTab.permissionGranted = false;
          activeTab.permissionPending = true;
          renderSharedTabs();
          if (!messages.some((m) => m.role === 'permission' && m.origin === activeTab.origin)) {
            showPendingOriginGrantCard(activeTab);
          }
        }
      } catch { /* non-fatal; LLM can still retry page_inspect */ }
    }

    const tabContext = buildSelectedTabsContext(selectedTabs.map((t) => t.snapshot));
    const domContext = latestInsp && !latestInsp.stale ? formatPerceptionForModel(latestInsp) : '';
    const combinedSystem = [SYSTEM_PROMPT, tabContext, domContext].filter(Boolean).join('\n\n');

    if (useTools) {
    const ctrl = new AbortController();
    activeToolAbort = ctrl;
    renderAllMessages();
    setRunning(true, isAgent ? 'Running agent plan…' : 'Running with tools…');

    const pendingAssistant = { role: 'assistant', text: '', model: prov.model || prov.type, streaming: true };
    messages.push(pendingAssistant);
    renderAllMessages();

    try {
      const adapter = createProviderAdapter(prov);
      let result;
      if (isAgent) {
        result = await runAgentTask({
          registry: toolRegistry,
          adapter,
          messages: priorChat,
          systemPrompt: combinedSystem,
          model: prov.model,
          fallbackModels: prov.fallbackModels || [],
          context: { hasAttachedTab: Boolean(activeTab), origin: activeTab?.origin || '' },
          hasOriginPermission: (orig) => ensureTabOriginPermission(orig, { request: false }),
          onNavigationAutoResume: async ({ tabId, urlAfter }) => {
            if (typeof tabId === 'number') {
              refStore.invalidateOnNavigation(tabId, urlAfter);
              if (latestInspectionTabId === tabId) {
                inspectionStatusLabel = 'STALE';
                renderInspectionPanel();
              }
              await waitForTabLoad(tabId, { timeoutMs: 4000 });
            }
          },
          onFallback: ({ fromModel, toModel }) => {
            if (myConvId !== conversationId) return;
            pendingAssistant.model = toModel;
            composerMeta.textContent = `Switched from ${fromModel} to ${toModel}`;
            statusEl.textContent = `Primary unavailable — switched to ${toModel}`;
          },
          signal: ctrl.signal,
          requestApproval: (req) => requestToolApproval(req),
          confirmNavigationResume: (info) => askNavigationResume(info),
          onEvent: (evt) => {
            if (myConvId !== conversationId) return;
            renderPlanPanel(evt.state, evt.plan);
            if (evt.type === 'step_completed' || evt.type === 'step_recovered' || evt.type === 'approval_required' || evt.type === 'navigation_resumed') {
              const cardEvt = evt.type === 'approval_required'
                ? { name: evt.name, status: 'awaiting_approval', summary: evt.summary, args: evt.args }
                : evt.type === 'step_recovered'
                  ? { name: evt.tool, status: 'recovered', summary: evt.message }
                  : evt.type === 'navigation_resumed'
                    ? { name: 'navigation', status: 'done', summary: evt.message }
                    : { name: evt.tool, status: evt.outcome?.ok ? 'done' : 'error', summary: evt.outcome?.summary, outcome: evt.outcome };
              const idx = messages.indexOf(pendingAssistant);
              const entry = { role: 'tool', event: cardEvt };
              if (idx >= 0) messages.splice(idx, 0, entry);
              else messages.push(entry);
              renderAllMessages();
            }
          },
        });
      } else {
        result = await runBoundedToolTurn({
          registry: toolRegistry,
          adapter,
          messages: priorChat,
          systemPrompt: combinedSystem,
          model: prov.model,
          fallbackModels: prov.fallbackModels || [],
          context: { hasAttachedTab: Boolean(activeTab) },
          onFallback: ({ fromModel, toModel }) => {
            if (myConvId !== conversationId) return;
            pendingAssistant.model = toModel;
            composerMeta.textContent = `Switched from ${fromModel} to ${toModel}`;
            statusEl.textContent = `Primary unavailable — switched to ${toModel}`;
          },
          signal: ctrl.signal,
          requestApproval: (req) => requestToolApproval(req),
          onToolEvent: (evt) => {
            if (myConvId !== conversationId) return;
            const idx = messages.indexOf(pendingAssistant);
            const entry = { role: 'tool', event: evt };
            if (idx >= 0) messages.splice(idx, 0, entry);
            else messages.push(entry);
            renderAllMessages();
          },
        });
      }
      if (myConvId !== conversationId) return;
      pendingAssistant.streaming = false;
      pendingAssistant.model = result.model || pendingAssistant.model;
      pendingAssistant.text = result.text || '';
      renderAllMessages();
      await persistActiveThread();
    } catch (err) {
      if (myConvId !== conversationId) return;
      pendingAssistant.streaming = false;
      if (err?.code === 'CANCELLED' || err?.name === 'AbortError') {
        const idx = messages.indexOf(pendingAssistant);
        if (idx >= 0 && !pendingAssistant.text) messages.splice(idx, 1);
        renderAllMessages();
      } else {
        const idx = messages.indexOf(pendingAssistant);
        if (idx >= 0 && !pendingAssistant.text) messages.splice(idx, 1);
        renderAllMessages();
        showError(err?.message || 'AI request failed.');
      }
    } finally {
      if (activeToolAbort === ctrl) activeToolAbort = null;
      setRunning(isAnyRunning());
    }
    return;
  }

  const assistantMsg = { role: 'assistant', text: '', model: prov.model || prov.type, streaming: true };
  messages.push(assistantMsg);
  renderAllMessages();
  const lastArt = messagesEl.lastElementChild;
  const lastBody = lastArt?.querySelector('div');
  setRunning(true);

  try {
    await chatCtrl.send({
      providerConfig: prov,
      messages: priorChat,
      systemPrompt: combinedSystem,
      model: prov.model,
      fallbackModels: prov.fallbackModels || [],
      stream: true,
      conversationId: myConvId,
      getActiveConversationId: () => conversationId,
      onFallback: ({ fromModel, toModel }) => {
        assistantMsg.model = toModel;
        composerMeta.textContent = `Switched from ${fromModel} to ${toModel}`;
        statusEl.textContent = `Primary unavailable — switched to ${toModel}`;
      },
      onChunk: (_delta, fullText, answeringModel) => {
        assistantMsg.text = fullText;
        if (answeringModel) assistantMsg.model = answeringModel;
        if (lastBody) renderSafeContent(lastBody, fullText);
        messagesEl.scrollTop = messagesEl.scrollHeight;
      },
      onComplete: (res) => {
        assistantMsg.streaming = false;
        assistantMsg.model = res.model || assistantMsg.model;
        assistantMsg.text = res.text;
        lastArt?.classList.remove('is-streaming');
        renderAllMessages();
        persistActiveThread();
      },
      onError: (err) => {
        assistantMsg.streaming = false;
        lastArt?.classList.remove('is-streaming');
        if (err?.code === 'CANCELLED') {
          if (!assistantMsg.text) messages.pop();
          renderAllMessages();
          return;
        }
        if (!assistantMsg.text) {
          messages.pop();
          renderAllMessages();
        }
        showError(err?.message || 'AI request failed.');
      },
    });
  } catch {
    // Error already surfaced via onError
  } finally {
    setRunning(isAnyRunning());
  }
  })();
}

providerSelect.addEventListener('change', async () => {
  const id = providerSelect.value;
  if (!id) return;
  activeProviderId = id;
  await setActiveAiProvider(id);
  syncProviderUi();
});
modelSelect?.addEventListener('change', async () => {
  const cur = activeProvider();
  const nextModel = modelSelect.value;
  if (!cur || !nextModel) return;
  await upsertAiProvider({ ...cur, model: nextModel }, { setActive: true });
  await refreshProviders();
});

pickTabsBtn.addEventListener('click', openTabPicker);
inspectPageBtn.addEventListener('click', handleInspectAttachedTab);
refreshInspectBtn.addEventListener('click', handleInspectAttachedTab);
toggleElementsBtn.addEventListener('click', () => {
  const show = inspectElementsList.hidden;
  inspectElementsList.hidden = !show;
  toggleElementsBtn.textContent = show ? 'Hide elements' : 'Show elements';
  toggleElementsBtn.setAttribute('aria-expanded', String(show));
});
clearTabsBtn.addEventListener('click', () => {
  selectedTabs = [];
  refStore.clear();
  approvalStore.clear();
  latestInspectionTabId = null;
  renderSharedTabs();
});

// Invalidate ephemeral references immediately when an attached tab navigates or closes
chrome?.tabs?.onUpdated?.addListener?.((tabId, changeInfo) => {
  if (!selectedTabs.length) return;
  const hit = selectedTabs.find((t) => t.id === tabId);
  if (!hit) return;
  if (changeInfo.url || changeInfo.status === 'loading') {
    refStore.invalidateOnNavigation(tabId, changeInfo.url);
    if (latestInspectionTabId === tabId) {
      inspectionStatusLabel = 'STALE';
      renderInspectionPanel();
    }
  }
});
chrome?.tabs?.onRemoved?.addListener?.((tabId) => {
  if (!selectedTabs.length) return;
  const had = selectedTabs.some((t) => t.id === tabId);
  if (!had) return;
  selectedTabs = selectedTabs.filter((t) => t.id !== tabId);
  refStore.invalidateTab(tabId);
  if (latestInspectionTabId === tabId) {
    inspectionStatusLabel = 'DETACHED';
    renderInspectionPanel();
    latestInspectionTabId = null;
  }
  renderSharedTabs();
});
tabPickerCancel.addEventListener('click', () => {
  tabPickerModal.hidden = true;
  pickTabsBtn.focus();
});
tabPickerApply.addEventListener('click', applyTabPickerSelection);

toolApprovalDeny.addEventListener('click', () => resolvePendingApproval(false));
toolApprovalAllowSession?.addEventListener('click', () => resolvePendingApproval(true, { trustOriginForSession: true }));
toolApprovalApprove.addEventListener('click', () => resolvePendingApproval(true));
revokeAllTrustBtn?.addEventListener('click', () => {
  sessionTrustedOrigins.clear();
  renderSessionTrustBar();
});

sendBtn.addEventListener('click', handleSend);
agentModeToggle.addEventListener('change', () => {
  if (agentModeToggle.checked) toolsToggle.checked = true;
});
toolsToggle.addEventListener('change', () => {
  if (!toolsToggle.checked) agentModeToggle.checked = false;
});
stopBtn.addEventListener('click', () => {
  stopActiveRequests();
  setRunning(false);
});
newChatBtn.addEventListener('click', startNewConversation);
clearChatBtn.addEventListener('click', () => {
  if (!messages.length) return;
  confirmModal.hidden = false;
  confirmCancel.focus();
});
confirmCancel.addEventListener('click', () => {
  confirmModal.hidden = true;
  clearChatBtn.focus();
});
confirmOk.addEventListener('click', () => {
  confirmModal.hidden = true;
  startNewConversation();
});

// Close any open modal cleanly on Escape regardless of where focus sits
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!toolApprovalModal.hidden) {
    resolvePendingApproval(false);
  } else if (!navResumeModal.hidden) {
    resolveNavResume(false);
  } else if (!tabPickerModal.hidden) {
    tabPickerModal.hidden = true;
    pickTabsBtn.focus();
  } else if (!confirmModal.hidden) {
    confirmModal.hidden = true;
    clearChatBtn.focus();
  }
});
async function openAiSettings() {
  const baseUrl = chrome?.runtime?.getURL?.('newtab.html') || 'newtab.html';
  const targetUrl = `${baseUrl}#settings-ai`;
  try {
    if (chrome?.tabs?.query && chrome?.tabs?.update) {
      const existing = await chrome.tabs.query({ url: `${baseUrl}*` });
      if (existing && existing.length > 0 && typeof existing[0].id === 'number') {
        await chrome.tabs.update(existing[0].id, { url: targetUrl, active: true });
        if (typeof existing[0].windowId === 'number' && chrome?.windows?.update) {
          await chrome.windows.update(existing[0].windowId, { focused: true });
        }
        return;
      }
    }
  } catch { /* fall through to creating a new tab */ }
  chrome?.tabs?.create ? chrome.tabs.create({ url: targetUrl }) : window.open(targetUrl, '_blank', 'noopener,noreferrer');
}

settingsBtn.addEventListener('click', openAiSettings);
emptySettingsBtn?.addEventListener('click', openAiSettings);

let lastThemeSettings = { theme: 'dark', accentColor: '#6366f1' };
async function syncThemeFromStorage() {
  try {
    const got = await chrome?.storage?.local?.get?.('state');
    const st = got?.state?.settings;
    if (st && typeof st === 'object') {
      lastThemeSettings = { theme: st.theme || 'dark', accentColor: st.accentColor || '#6366f1' };
    }
  } catch { /* keep default dark */ }
  applyTheme(lastThemeSettings);
}
watchSystemTheme(() => lastThemeSettings);

promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    handleSend();
  }
});

// React live when user updates providers or theme from Settings in another tab
chrome?.storage?.onChanged?.addListener?.((changes, area) => {
  if (area !== 'local') return;
  if (changes[AI_PROVIDERS_KEY] || changes[AI_ACTIVE_PROVIDER_KEY]) {
    refreshProviders();
  }
  if (changes.state) {
    syncThemeFromStorage();
    refreshDockAppsCache();
  }
});

syncThemeFromStorage();
attachRubberBand(messagesEl);
attachSpotlight(quickChips, '.sp-chip');
refreshDockAppsCache();
renderSharedTabs();
renderSessionTrustBar();
refreshTabPermissionStates();
refreshProviders();
loadAiThreads().then((t) => { threads = t; renderThreadsList(); }).catch(() => {});

// Consume any pending prompt forwarded from New Tab /ai command (memory-only storage.session)
async function consumePendingPrompt() {
  try {
    const sess = chrome?.storage?.session;
    if (!sess) return;
    const got = await sess.get('ai:pendingPrompt');
    const pending = got?.['ai:pendingPrompt'];
    if (!pending || typeof pending.prompt !== 'string' || !pending.prompt.trim()) return;
    await sess.remove('ai:pendingPrompt');
    promptInput.value = pending.prompt.trim();
    promptInput.focus();
    if (pending.autoSend && isAiConfigured(activeProvider()) && !isAnyRunning()) {
      await handleSend();
    }
  } catch { /* ignore */ }
}
consumePendingPrompt();
chrome?.storage?.onChanged?.addListener?.((changes, area) => {
  if (area === 'session' && changes['ai:pendingPrompt']?.newValue) {
    consumePendingPrompt();
  }
});

threadsBtn.addEventListener('click', async () => {
  const show = threadsPanel.hidden;
  if (show) {
    threadsPanel.hidden = false;
    threadsBtn.setAttribute('aria-expanded', 'true');
    threadsList.replaceChildren();
    for (let i = 0; i < 3; i++) {
      const sk = document.createElement('div');
      sk.className = 'sp-skeleton-row';
      threadsList.append(sk);
    }
    threads = await loadAiThreads().catch(() => []);
    renderThreadsList();
    return;
  }
  threadsPanel.hidden = true;
  threadsBtn.setAttribute('aria-expanded', 'false');
});
threadsCloseBtn.addEventListener('click', () => {
  threadsPanel.hidden = true;
  threadsBtn.setAttribute('aria-expanded', 'false');
});
navResumeStop.addEventListener('click', () => resolveNavResume(false));
navResumeContinue.addEventListener('click', () => {
  // Synchronous MV3 user-gesture permission request BEFORE any await when crossing origins!
  const ctx = pendingNavResumeContext;
  const permPromise = ctx?.needsPermission && ctx?.originAfter
    ? requestOriginPermissionNow(ctx.originAfter)
    : null;
  resolveNavResume(true, { permPromise });
});

quickChips?.addEventListener('click', (e) => {
  const btn = e.target.closest?.('.sp-chip');
  if (!btn || btn.disabled) return;
  const kind = btn.dataset.quick;
  const map = {
    summarize: 'Summarize the attached page concisely with key bullet points.',
    tasks: 'Extract actionable tasks from this page and suggest To-do items (ask before creating).',
    compare: 'Compare the explicitly attached tabs side by side.',
    inspect: 'Inspect the interactive elements on the attached tab and list safe actions.',
    myday: 'Summarize my open To-do tasks and upcoming Calendar entries for today.',
  };
  if (kind === 'inspect' && selectedTabs.length) {
    handleInspectAttachedTab();
    return;
  }
  promptInput.value = map[kind] || '';
  if (kind !== 'summarize') toolsToggle.checked = true;
  promptInput.focus();
});
