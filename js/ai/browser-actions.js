// Narrowly scoped safe browser action tools & isolated-world executor (Phase 4.5D).
// Security invariants:
// - Reuses the existing Phase 4.5C tool registry and bounded tool loop (zero duplication).
// - Zero chrome.debugger, zero arbitrary CSS selectors, zero arbitrary JS execution.
// - Revalidates inspectionId, pageFingerprint, element connectivity, visibility,
//   structural fingerprint, and prohibited rules INSIDE the isolated world before acting.
// - NEVER submits forms, enters passwords/OTP/payment details, uploads/downloads files,
//   or silently skips failed fields.
// - Every state-changing action requires a contextual, short-lived, ONE-TIME approval token.
// - Audit log records non-sensitive metadata ONLY (never typed values or raw page text).
import {
  classifyBrowserAction,
  computePayloadDigest,
  createApprovalRegistry,
  sanitizeUrlForPerception,
} from './action-risk.js';
import {
  MAX_PERCEPTION_ELEMENTS,
  MAX_PERCEPTION_FORMS,
  MAX_PERCEPTION_HEADINGS,
  MAX_PERCEPTION_OPTIONS,
  MAX_PERCEPTION_TEXT_CHARS,
  MAX_SCROLL_DELTA_PX,
  createElementRefStore,
  extractDomPerceptionInPage,
  extractStructuredPageDataInPage,
  formatPerceptionForModel,
} from './dom-perception.js';
import { fenceUntrustedPageContent, isEligibleTabUrl, MAX_SELECTED_TABS, stripHiddenControlChars } from './tab-context.js';

export const MAX_FILL_FIELDS = 12;
export const MAX_TYPED_TEXT_CHARS = 1_000;

/**
 * Self-contained isolated-world executor for approved Phase 4.5D actions.
 * Runs via chrome.scripting.executeScript({ target: { tabId }, func, args }).
 * Zero closure references, zero innerHTML, zero eval, zero form.submit().
 */
export function executePageActionInWorld(req) {
  const MAX_SCROLL = 1200;
  const BLOCKED_HREF_RE = /^(javascript|data|vbscript|blob|file|chrome|chrome-extension|edge|about|devtools|view-source|mailto|tel|sms):/i;
  const BLOCKED_HOST_RE = /(^|\.)spotify\.com$/i;
  const SENSITIVE_AC_RE = /(current-password|new-password|one-time-code|cc-|credit-card|transaction-amount|transaction-currency)/i;
  const SENSITIVE_NAME_RE = /\b(password|passwd|passcode|pwd|otp|one[-_ ]?time[-_ ]?code|2fa|mfa|totp|authenticator|verification[-_ ]?code|security[-_ ]?(code|answer|question)|recovery[-_ ]?code|credit[-_ ]?card|card[-_ ]?number|debit[-_ ]?card|cvv|cvc|csc|expir(y|ation)|routing[-_ ]?number|iban|swift|ssn|social[-_ ]?security|tax[-_ ]?id|bank[-_ ]?account|api[-_ ]?key|secret[-_ ]?key|private[-_ ]?key|access[-_ ]?token|bearer[-_ ]?token|client[-_ ]?secret|pin[-_ ]?code)\b/i;

  const isVisible = (el) => {
    if (!el || el.nodeType !== 1 || !el.isConnected) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    const rect = el.getBoundingClientRect?.();
    if (rect && rect.width === 0 && rect.height === 0) return false;
    return true;
  };

  const isSubmitControl = (el) => {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'input' && (type === 'submit' || type === 'image')) return true;
    if (tag === 'button' && (type === 'submit' || (!type && el.closest('form')))) return true;
    return false;
  };

  const isSensitive = (el) => {
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (type === 'password' || type === 'hidden') return true;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac && SENSITIVE_AC_RE.test(ac)) return true;
    const bag = [el.getAttribute('name'), el.id, el.getAttribute('aria-label'), el.getAttribute('placeholder')].filter(Boolean).join(' ');
    return SENSITIVE_NAME_RE.test(bag);
  };

  const setNativeValue = (el, val) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc?.set) desc.set.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const getScrollState = () => ({
    scrollX: Math.round(window.scrollX || 0),
    scrollY: Math.round(window.scrollY || 0),
    maxScrollY: Math.max(0, Math.round((document.documentElement?.scrollHeight || 0) - (window.innerHeight || 0))),
    atTop: Math.round(window.scrollY || 0) <= 0,
    atBottom: Math.round((window.scrollY || 0) + (window.innerHeight || 0)) >= Math.round(document.documentElement?.scrollHeight || 0) - 2,
  });

  if (req.action === 'scroll') {
    if (req.expectedOrigin && location.origin !== req.expectedOrigin) {
      return { ok: false, code: 'CROSS_ORIGIN_REFERENCE', message: 'Page origin changed before scrolling.' };
    }
    const dy = Math.max(-MAX_SCROLL, Math.min(MAX_SCROLL, Math.round(Number(req.deltaY) || 0)));
    const dx = Math.max(-MAX_SCROLL, Math.min(MAX_SCROLL, Math.round(Number(req.deltaX) || 0)));
    window.scrollBy({ top: dy, left: dx, behavior: 'instant' });
    return {
      ok: true,
      action: 'scroll',
      appliedDeltaY: dy,
      appliedDeltaX: dx,
      url: location.href,
      origin: location.origin,
      scroll: getScrollState(),
    };
  }

  const iso = globalThis.__smarttabsIsoRefs45d;
  if (!iso || iso.inspectionId !== req.inspectionId) {
    return { ok: false, code: 'STALE_REFERENCE', message: 'Inspection context expired or changed. Re-inspect the page.' };
  }
  if (iso.origin !== location.origin || iso.url !== location.href) {
    return { ok: false, code: 'NAVIGATION_INVALIDATED', message: 'Page navigated since inspection. Re-inspect the page.' };
  }
  if (req.pageFingerprint && iso.pageFingerprint !== req.pageFingerprint) {
    return { ok: false, code: 'STALE_REFERENCE', message: 'DOM changed since inspection. Re-inspect the page.' };
  }

  const fnvHash = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  };

  const getDomPath = (el) => {
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 6) {
      const tag = cur.tagName.toLowerCase();
      let idx = 0;
      let sib = cur.previousElementSibling;
      while (sib) { if (sib.tagName === cur.tagName) idx++; sib = sib.previousElementSibling; }
      parts.unshift(`${tag}[${idx}]`);
      cur = cur.parentElement;
      depth++;
    }
    return parts.join('/');
  };

  const computeLiveFingerprint = (el, formId = '') => {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || (tag === 'input' ? 'text' : '')).toLowerCase();
    const role = (el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag)).trim().slice(0, 32);
    let hrefOrigin = '';
    if (tag === 'a') {
      const rawHref = el.getAttribute('href') || '';
      if (rawHref) {
        if (BLOCKED_HREF_RE.test(rawHref.trim())) hrefOrigin = 'blocked';
        else {
          try { hrefOrigin = new URL(rawHref, location.href).origin; } catch { hrefOrigin = 'invalid'; }
        }
      }
    }
    const submitCtl = isSubmitControl(el);
    const sensitive = (tag === 'input' || tag === 'textarea' || tag === 'select') ? isSensitive(el) : false;
    return fnvHash([
      tag,
      type,
      role,
      el.id || '',
      el.getAttribute('name') || '',
      hrefOrigin,
      formId,
      getDomPath(el),
      submitCtl ? 'S' : '-',
      sensitive ? 'P' : '-',
    ].join('|'));
  };

  const resolveEl = (ref, expectedFp) => {
    const rec = iso.elements.get(ref);
    if (!rec || !rec.el) {
      return { ok: false, code: 'STALE_REFERENCE', message: `Reference "${ref}" not found in current inspection.` };
    }
    if (!rec.el.isConnected) {
      return { ok: false, code: 'ELEMENT_DISCONNECTED', message: `Element "${ref}" is no longer connected to the page.` };
    }
    // Check live form ownership (catches element reparented into a different form)
    const curForm = rec.el.closest?.('form') || null;
    if ('formEl' in rec && curForm !== rec.formEl) {
      return { ok: false, code: 'STALE_REFERENCE', message: `Element "${ref}" moved to a different form since inspection.` };
    }
    // Recompute LIVE structural fingerprint from current DOM (never trust cached snapshot alone)
    const liveFp = computeLiveFingerprint(rec.el, rec.formId || '');
    if (expectedFp && (rec.domFingerprint !== expectedFp || liveFp !== expectedFp)) {
      return { ok: false, code: 'STALE_REFERENCE', message: `Element "${ref}" mutated since inspection. Re-inspect the page.` };
    }
    if (!isVisible(rec.el)) {
      return { ok: false, code: 'ELEMENT_NOT_VISIBLE', message: `Element "${ref}" is hidden or not visible.` };
    }
    if (rec.el.disabled || rec.el.getAttribute('aria-disabled') === 'true') {
      return { ok: false, code: 'ELEMENT_DISABLED', message: `Element "${ref}" is disabled.` };
    }
    return { ok: true, el: rec.el };
  };

  if (req.action === 'click') {
    const got = resolveEl(req.ref, req.domFingerprint);
    if (!got.ok) return got;
    const el = got.el;
    if (isSubmitControl(el)) {
      return { ok: false, code: 'PROHIBITED_ACTION', message: 'Form submission is prohibited in Phase 4.5D.' };
    }
    if (el.tagName === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'file') {
      return { ok: false, code: 'PROHIBITED_ACTION', message: 'File upload controls are prohibited.' };
    }
    if (el.tagName === 'A') {
      const href = (el.getAttribute('href') || '').trim();
      if (href && BLOCKED_HREF_RE.test(href)) {
        return { ok: false, code: 'PROHIBITED_ACTION', message: 'Blocked link scheme.' };
      }
      if (href) {
        try {
          const u = new URL(href, location.href);
          if ((u.protocol !== 'https:' && u.protocol !== 'http:') || BLOCKED_HOST_RE.test(u.hostname)) {
            return { ok: false, code: 'PROHIBITED_ACTION', message: 'Blocked link destination.' };
          }
        } catch {
          return { ok: false, code: 'PROHIBITED_ACTION', message: 'Invalid link destination.' };
        }
      }
    }
    el.click();
    return { ok: true, action: 'click', ref: req.ref, urlAfter: location.href };
  }

  if (req.action === 'type') {
    const got = resolveEl(req.ref, req.domFingerprint);
    if (!got.ok) return got;
    const el = got.el;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || (tag === 'input' ? 'text' : '')).toLowerCase();
    const eligible = tag === 'textarea' || (tag === 'input' && ['', 'text', 'search', 'url', 'tel', 'email', 'number'].includes(type));
    if (!eligible) return { ok: false, code: 'PROHIBITED_ACTION', message: 'Target element is not an eligible text field.' };
    if (el.readOnly) return { ok: false, code: 'ELEMENT_READONLY', message: 'Target field is read-only.' };
    if (isSensitive(el)) return { ok: false, code: 'PROHIBITED_ACTION', message: 'Sensitive fields cannot be edited.' };
    el.focus?.();
    setNativeValue(el, String(req.value ?? ''));
    return { ok: true, action: 'type', ref: req.ref, length: String(req.value ?? '').length };
  }

  if (req.action === 'fill') {
    const fields = Array.isArray(req.fields) ? req.fields : [];
    const resolved = [];
    // Atomic preflight: validate EVERY field before mutating ANY element
    for (const f of fields) {
      const got = resolveEl(f.ref, f.domFingerprint);
      if (!got.ok) return { ...got, failedRef: f.ref };
      const el = got.el;
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || (tag === 'input' ? 'text' : '')).toLowerCase();
      const eligible = tag === 'textarea' || (tag === 'input' && ['', 'text', 'search', 'url', 'tel', 'email', 'number'].includes(type));
      if (!eligible) return { ok: false, code: 'PROHIBITED_ACTION', message: `Field "${f.ref}" is not an eligible text field.`, failedRef: f.ref };
      if (el.readOnly) return { ok: false, code: 'ELEMENT_READONLY', message: `Field "${f.ref}" is read-only.`, failedRef: f.ref };
      if (isSensitive(el)) return { ok: false, code: 'PROHIBITED_ACTION', message: `Field "${f.ref}" is sensitive and blocked.`, failedRef: f.ref };
      resolved.push({ el, ref: f.ref, value: String(f.value ?? '') });
    }
    for (const r of resolved) {
      r.el.focus?.();
      setNativeValue(r.el, r.value);
    }
    return { ok: true, action: 'fill', filledCount: resolved.length, refs: resolved.map((r) => r.ref) };
  }

  if (req.action === 'select') {
    const got = resolveEl(req.ref, req.domFingerprint);
    if (!got.ok) return got;
    const el = got.el;
    if (el.tagName !== 'SELECT') return { ok: false, code: 'PROHIBITED_ACTION', message: 'Target element is not a native select dropdown.' };
    if (isSensitive(el)) return { ok: false, code: 'PROHIBITED_ACTION', message: 'Sensitive select element is blocked.' };
    const opt = [...el.options].find((o) => o.value === req.value || (o.textContent || '').trim() === req.value);
    if (!opt) return { ok: false, code: 'OPTION_NOT_FOUND', message: 'Requested dropdown option does not exist.' };
    if (opt.disabled) return { ok: false, code: 'OPTION_DISABLED', message: 'Requested dropdown option is disabled.' };
    el.value = opt.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, action: 'select', ref: req.ref, selectedValue: opt.value, selectedLabel: (opt.textContent || '').trim() };
  }

  return { ok: false, code: 'UNKNOWN_ACTION', message: 'Unsupported action.' };
}

async function defaultExecuteInTab(tabId, func, args = []) {
  const scripting = globalThis.chrome?.scripting;
  if (!scripting?.executeScript) {
    throw new Error('Browser scripting API is unavailable.');
  }
  const results = await scripting.executeScript({
    target: { tabId },
    func,
    args,
  });
  return results?.[0]?.result;
}

/**
 * Default live tab check via chrome.tabs.get (when optional `tabs` permission is granted).
 */
async function defaultGetCurrentTabInfo(tabId, fallbackTab) {
  const tabsApi = globalThis.chrome?.tabs;
  if (!tabsApi?.get) {
    return fallbackTab ? { id: fallbackTab.id, url: fallbackTab.url, origin: fallbackTab.origin, title: fallbackTab.title } : null;
  }
  try {
    const t = await tabsApi.get(tabId);
    if (!t || !t.url) return null;
    let origin = '';
    try { origin = new URL(t.url).origin; } catch { origin = ''; }
    return { id: t.id, url: t.url, origin, title: t.title || origin };
  } catch {
    return null;
  }
}

/* ---------------- URL opening & instant navigation fast-path ---------------- */

export const COMMON_APP_URLS = Object.freeze({
  whatsapp: { label: 'WhatsApp', url: 'https://web.whatsapp.com' },
  wa: { label: 'WhatsApp', url: 'https://web.whatsapp.com' },
  gmail: { label: 'Gmail', url: 'https://mail.google.com' },
  mail: { label: 'Gmail', url: 'https://mail.google.com' },
  github: { label: 'GitHub', url: 'https://github.com' },
  gh: { label: 'GitHub', url: 'https://github.com' },
  youtube: { label: 'YouTube', url: 'https://www.youtube.com' },
  yt: { label: 'YouTube', url: 'https://www.youtube.com' },
  chatgpt: { label: 'ChatGPT', url: 'https://chatgpt.com' },
  gpt: { label: 'ChatGPT', url: 'https://chatgpt.com' },
  claude: { label: 'Claude', url: 'https://claude.ai' },
  gemini: { label: 'Gemini', url: 'https://gemini.google.com' },
  perplexity: { label: 'Perplexity', url: 'https://www.perplexity.ai' },
  reddit: { label: 'Reddit', url: 'https://www.reddit.com' },
  linkedin: { label: 'LinkedIn', url: 'https://www.linkedin.com' },
  x: { label: 'X', url: 'https://x.com' },
  twitter: { label: 'X', url: 'https://x.com' },
  notion: { label: 'Notion', url: 'https://www.notion.so' },
  figma: { label: 'Figma', url: 'https://www.figma.com' },
  drive: { label: 'Google Drive', url: 'https://drive.google.com' },
  calendar: { label: 'Google Calendar', url: 'https://calendar.google.com' },
  docs: { label: 'Google Docs', url: 'https://docs.google.com' },
  sheets: { label: 'Google Sheets', url: 'https://sheets.google.com' },
  maps: { label: 'Google Maps', url: 'https://maps.google.com' },
  netflix: { label: 'Netflix', url: 'https://www.netflix.com' },
  discord: { label: 'Discord', url: 'https://discord.com/app' },
  slack: { label: 'Slack', url: 'https://app.slack.com' },
  telegram: { label: 'Telegram', url: 'https://web.telegram.org' },
  instagram: { label: 'Instagram', url: 'https://www.instagram.com' },
  stackoverflow: { label: 'Stack Overflow', url: 'https://stackoverflow.com' },
  vercel: { label: 'Vercel', url: 'https://vercel.com' },
  linear: { label: 'Linear', url: 'https://linear.app' },
  supabase: { label: 'Supabase', url: 'https://supabase.com/dashboard' },
});

const OPEN_BLOCKED_HOST_RE = /(^|\.)spotify\.com$/i;
const COMPOUND_OPEN_RE = /\b(and|then|read|summarize|reply|send|click|type|fill|search|check|find|write|create|delete|compare|inspect|extract|list|tell)\b|[,;\n]/i;
const DIRECT_DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?:\/[^\s]*)?$/i;

/**
 * Strictly validate an https:// URL permitted for browser_open_url.
 * Blocks javascript:, data:, file:, chrome:, http:, userinfo, and Spotify hosts.
 */
export function validateOpenUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return { ok: false, code: 'INVALID_URL', reason: 'URL is required.' };
  let u;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, code: 'INVALID_URL', reason: 'Enter a valid https:// URL.' };
  }
  if (u.protocol !== 'https:') {
    return { ok: false, code: 'PROHIBITED_ACTION', reason: 'Only https:// URLs can be opened.' };
  }
  if (u.username || u.password) {
    return { ok: false, code: 'PROHIBITED_ACTION', reason: 'URLs with embedded credentials are blocked.' };
  }
  const cleanHost = String(u.hostname || '').toLowerCase().replace(/\.+$/, '');
  if (!cleanHost || OPEN_BLOCKED_HOST_RE.test(cleanHost)) {
    return { ok: false, code: 'PROHIBITED_ACTION', reason: 'Spotify domains are permanently blocked from AI navigation.' };
  }
  return { ok: true, url: u.href };
}

/**
 * Resolve explicit single-intent commands like "open whatsapp", "open wa", or "open example.com".
 * Returns null when the prompt is NOT a simple open command (so the LLM handles it normally).
 * Returns { blocked: true, target, reason } when the target violates security/isolation rules.
 */
export function resolveInstantOpenCommand(text, { apps = [] } = {}) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 140) return null;
  const m = raw.match(/^(?:open|launch|go\s+to)\s+(.+?)\s*[.!?]*$/i);
  if (!m) return null;
  const target = m[1].trim().replace(/^["'`]+|["'`]+$/g, '');
  if (!target || COMPOUND_OPEN_RE.test(target)) return null;

  const key = target.toLowerCase().replace(/\s+/g, ' ').trim();
  const compactKey = key.replace(/\s+/g, '');

  // Explicit Spotify / unsafe scheme refusal (fail closed before calling LLM)
  if (/\bspotify\b/i.test(key) || /^(javascript|data|file|chrome|edge|about|vbscript|blob):/i.test(target)) {
    return {
      blocked: true,
      target,
      reason: /\bspotify\b/i.test(key)
        ? 'Spotify is permanently isolated from SmartTabs AI and cannot be opened here.'
        : 'Blocked unsafe URL scheme. Only https:// sites can be opened.',
    };
  }

  // Explicit full URL (must pass validateOpenUrl)
  if (/^https?:\/\//i.test(target)) {
    const chk = validateOpenUrl(target);
    if (!chk.ok) return { blocked: true, target, reason: chk.reason };
    let hostLabel = target;
    try { hostLabel = new URL(chk.url).hostname; } catch { /* ignore */ }
    return { blocked: false, label: hostLabel, url: chk.url, source: 'direct_url' };
  }

  // 1. User's SmartTabs App Dock shortcuts (exact match, then startsWith)
  const dockApps = (Array.isArray(apps) ? apps : []).filter((a) => a && typeof a.url === 'string' && typeof a.name === 'string');
  const normName = (s) => String(s || '').toLowerCase().trim();
  const hit =
    dockApps.find((a) => normName(a.name) === key) ||
    dockApps.find((a) => normName(a.name).replace(/\s+/g, '') === compactKey) ||
    dockApps.find((a) => normName(a.name).startsWith(key) && key.length >= 3);
  if (hit) {
    const chk = validateOpenUrl(hit.url);
    if (!chk.ok) return { blocked: true, target: hit.name, reason: chk.reason };
    return { blocked: false, label: hit.name.trim(), url: chk.url, source: 'dock' };
  }

  // 2. Built-in common web app map
  const common = COMMON_APP_URLS[key] || COMMON_APP_URLS[compactKey];
  if (common) {
    return { blocked: false, label: common.label, url: common.url, source: 'builtin' };
  }

  // 3. Direct domain input (e.g. "open example.com")
  if (DIRECT_DOMAIN_RE.test(target)) {
    const chk = validateOpenUrl(`https://${target}`);
    if (!chk.ok) return { blocked: true, target, reason: chk.reason };
    let hostLabel = target;
    try { hostLabel = new URL(chk.url).hostname; } catch { /* ignore */ }
    return { blocked: false, label: hostLabel, url: chk.url, source: 'domain' };
  }

  return null;
}

export const MAX_AUTO_ATTACH_TABS = MAX_SELECTED_TABS;

/**
 * Wait briefly for a newly created tab to finish its initial navigation (`status === 'complete'`).
 * Always bounded by timeoutMs (default 6000ms) so slow pages never hang the Side Panel.
 */
export async function waitForTabLoad(tabId, { timeoutMs = 6000, tabsApi = globalThis.chrome?.tabs } = {}) {
  if (typeof tabId !== 'number' || !tabsApi) return null;
  try {
    const current = tabsApi.get ? await tabsApi.get(tabId).catch(() => null) : null;
    if (current?.status === 'complete') return current;
  } catch { /* fall through to listener */ }

  if (!tabsApi.onUpdated?.addListener) return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (info) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { tabsApi.onUpdated.removeListener?.(onUpdate); } catch { /* ignore */ }
      try { tabsApi.onRemoved?.removeListener?.(onRemove); } catch { /* ignore */ }
      resolve(info || null);
    };
    const onUpdate = (id, changeInfo, tab) => {
      if (id === tabId && changeInfo?.status === 'complete') {
        finish(tab || { id: tabId, status: 'complete' });
      }
    };
    const onRemove = (id) => {
      if (id === tabId) finish(null);
    };
    const timer = setTimeout(async () => {
      try {
        const snap = tabsApi.get ? await tabsApi.get(tabId).catch(() => null) : null;
        finish(snap);
      } catch {
        finish(null);
      }
    }, Math.max(100, Math.min(15_000, timeoutMs)));
    try {
      tabsApi.onUpdated.addListener(onUpdate);
      tabsApi.onRemoved?.addListener?.(onRemove);
    } catch {
      finish(null);
    }
  });
}

/**
 * Register the 9 narrowly scoped browser action tools onto an existing Phase 4.5C registry.
 */
export function registerBrowserActionTools({
  registry,
  refStore = createElementRefStore(),
  approvalStore = createApprovalRegistry(),
  getAttachedTab = () => null,
  getAllAttachedTabs = () => { const t = getAttachedTab(); return t ? [t] : []; },
  getCurrentTabInfo = (tabId, fallback) => defaultGetCurrentTabInfo(tabId, fallback),
  checkOriginPermission = null,
  executeInTab = defaultExecuteInTab,
  openUrlTab = async (url) => {
    if (globalThis.chrome?.tabs?.create) {
      return globalThis.chrome.tabs.create({ url, active: true });
    }
    throw Object.assign(new Error('Browser tab API unavailable.'), { code: 'EXECUTION_ERROR' });
  },
  waitForLoad = waitForTabLoad,
  onTabOpened = null,
  onAuditEvent = () => {},
} = {}) {
  const audit = ({ tool, tabId = null, origin = '', ref = '', riskCategory = '', status, errorCode = '' }) => {
    try {
      onAuditEvent({ ts: Date.now(), tool, tabId, origin, ref, riskCategory, status, ...(errorCode ? { errorCode } : {}) });
    } catch { /* never let audit listener break execution */ }
  };

  async function requireLiveAttachedTab(requestedTabId, toolName) {
    const attached = getAttachedTab(requestedTabId);
    if (!attached) {
      audit({ tool: toolName, tabId: requestedTabId ?? null, status: 'blocked', errorCode: 'TAB_NOT_ATTACHED' });
      return { ok: false, error: { code: 'TAB_NOT_ATTACHED', message: 'No explicitly attached tab selected. Click "Attach tabs" first.' } };
    }
    const live = await getCurrentTabInfo(attached.id, attached);
    if (!live) {
      refStore.invalidateTab(attached.id);
      audit({ tool: toolName, tabId: attached.id, origin: attached.origin, status: 'blocked', errorCode: 'TAB_DETACHED' });
      return { ok: false, error: { code: 'TAB_DETACHED', message: 'Attached tab was closed or detached.' } };
    }
    if (!isEligibleTabUrl(live.url)) {
      refStore.invalidateTab(attached.id);
      audit({ tool: toolName, tabId: attached.id, origin: live.origin, status: 'blocked', errorCode: 'INELIGIBLE_TAB' });
      return { ok: false, error: { code: 'INELIGIBLE_TAB', message: 'Current tab URL is not eligible for inspection or interaction.' } };
    }
    if (typeof checkOriginPermission === 'function') {
      const hasOrigin = Boolean(await checkOriginPermission(live.origin));
      if (!hasOrigin) {
        refStore.invalidateTab(attached.id);
        audit({ tool: toolName, tabId: attached.id, origin: live.origin, status: 'blocked', errorCode: 'PERMISSION_DENIED' });
        return { ok: false, error: { code: 'PERMISSION_DENIED', message: 'Host permission not granted for the attached tab origin. Re-attach the tab to grant access.' } };
      }
    }
    return { ok: true, tab: live, attached };
  }

  function makeElementPreview(el, extra = {}) {
    return {
      ref: el.ref,
      tag: el.tag,
      type: el.type || '',
      role: el.role || '',
      label: el.label || el.ariaLabel || el.text || el.tag,
      href: el.href || '',
      isExternalLink: Boolean(el.isExternalLink),
      ...extra,
    };
  }

  /* 1. page_inspect (READ) */
  registry.register({
    name: 'page_inspect',
    description: 'Inspect visible DOM structure and interactive elements of the explicitly attached tab (read-only, returns ephemeral element refs).',
    mode: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'integer', min: 1 },
      },
    },
    summarize: () => 'Inspect attached tab DOM (read-only)',
    async execute(args) {
      const check = await requireLiveAttachedTab(args.tabId, 'page_inspect');
      if (!check.ok) throw Object.assign(new Error(check.error.message), { code: check.error.code });
      const snap = await executeInTab(check.tab.id, extractDomPerceptionInPage, [{
        maxElements: MAX_PERCEPTION_ELEMENTS,
        maxText: MAX_PERCEPTION_TEXT_CHARS,
        maxHeadings: MAX_PERCEPTION_HEADINGS,
        maxForms: MAX_PERCEPTION_FORMS,
        maxOptions: MAX_PERCEPTION_OPTIONS,
      }]);
      if (!snap || !isEligibleTabUrl(snap.url)) {
        refStore.invalidateTab(check.tab.id);
        throw Object.assign(new Error('Tab inspection returned ineligible page data.'), { code: 'INELIGIBLE_TAB' });
      }
      const record = refStore.recordInspection({ tabId: check.tab.id, origin: snap.origin, url: snap.url, snapshot: snap });
      audit({ tool: 'page_inspect', tabId: check.tab.id, origin: record.origin, riskCategory: 'READ', status: 'done' });
      return {
        tabId: record.tabId,
        inspectionId: record.inspectionId,
        title: record.title,
        origin: record.origin,
        sanitizedUrl: record.sanitizedUrl,
        elementCount: record.elements.length,
        formCount: record.forms.length,
        truncated: record.truncated,
        riskCategory: 'READ',
        fencedContext: formatPerceptionForModel(record),
      };
    },
  });

  /* 2. page_scroll (LOW — bounded ±1200px) */
  registry.register({
    name: 'page_scroll',
    description: 'Scroll the explicitly attached tab by a bounded pixel offset (no looping).',
    mode: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'integer', min: 1 },
        deltaY: { type: 'integer', min: -MAX_SCROLL_DELTA_PX, max: MAX_SCROLL_DELTA_PX },
        deltaX: { type: 'integer', min: -MAX_SCROLL_DELTA_PX, max: MAX_SCROLL_DELTA_PX },
      },
    },
    summarize: (a) => `Scroll attached tab (${a.deltaY ?? 0}px vertical, ${a.deltaX ?? 0}px horizontal)`,
    async execute(args) {
      const check = await requireLiveAttachedTab(args.tabId, 'page_scroll');
      if (!check.ok) throw Object.assign(new Error(check.error.message), { code: check.error.code });
      const prev = refStore.getInspection(check.tab.id);
      if (prev && prev.url !== check.tab.url) {
        refStore.invalidateTab(check.tab.id);
        throw Object.assign(new Error('Page navigated since inspection. Re-inspect before scrolling.'), { code: 'NAVIGATION_INVALIDATED' });
      }
      const res = await executeInTab(check.tab.id, executePageActionInWorld, [{
        action: 'scroll',
        expectedOrigin: check.tab.origin,
        deltaY: args.deltaY ?? 500,
        deltaX: args.deltaX ?? 0,
      }]);
      if (!res?.ok) {
        audit({ tool: 'page_scroll', tabId: check.tab.id, origin: check.tab.origin, riskCategory: 'LOW', status: 'error', errorCode: res?.code || 'EXECUTION_ERROR' });
        throw Object.assign(new Error(res?.message || 'Scroll failed.'), { code: res?.code || 'EXECUTION_ERROR' });
      }
      audit({ tool: 'page_scroll', tabId: check.tab.id, origin: check.tab.origin, riskCategory: 'LOW', status: 'done' });
      return { tabId: check.tab.id, origin: res.origin, sanitizedUrl: sanitizeUrlForPerception(res.url), scroll: res.scroll, appliedDeltaY: res.appliedDeltaY, appliedDeltaX: res.appliedDeltaX, riskCategory: 'LOW' };
    },
  });

  /* 3. page_click (LOW / MODERATE — HIGH/PROHIBITED blocked; one-time approval required) */
  registry.register({
    name: 'page_click',
    description: 'Click a previously inspected safe button or link using its ephemeral element ref (requires one-time user approval; form submit & prohibited actions blocked).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['ref'],
      properties: {
        tabId: { type: 'integer', min: 1 },
        ref: { type: 'string', minLength: 3, maxLength: 40 },
      },
    },
    summarize: (a) => `Click inspected element ${a.ref}`,
    async preflight(args) {
      const tabCheck = await requireLiveAttachedTab(args.tabId, 'page_click');
      if (!tabCheck.ok) return { blocked: true, riskCategory: 'PROHIBITED', error: tabCheck.error };
      const got = refStore.resolveRef(args.ref, { tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, url: tabCheck.tab.url });
      if (!got.ok) return { blocked: true, riskCategory: 'PROHIBITED', error: { code: got.code, message: got.message } };
      const el = got.entry.element;
      const risk = classifyBrowserAction({ action: 'click', element: el, currentOrigin: tabCheck.tab.origin });
      if (!risk.allowed) {
        audit({ tool: 'page_click', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'blocked', errorCode: risk.reasons[0] || 'PROHIBITED_ACTION' });
        return { blocked: true, riskCategory: risk.category, error: { code: 'PROHIBITED_ACTION', message: `Click blocked (${risk.reasons.join(', ')}).` } };
      }
      const payloadHash = computePayloadDigest({ action: 'click', ref: el.ref, href: el.href || '' });
      return {
        needsConfirmation: true,
        mode: 'write',
        riskCategory: risk.category,
        summary: `Click ${el.tag} "${el.label || el.text || el.ref}"${el.isExternalLink ? ` (external: ${el.hrefOrigin})` : ''}`,
        preview: {
          actionType: 'Click element',
          tabId: tabCheck.tab.id,
          origin: tabCheck.tab.origin,
          element: makeElementPreview(el),
          effect: el.href ? `Navigate to ${el.href}` : `Activate ${el.role || el.tag}`,
          riskReasons: risk.reasons,
        },
        approvalContext: {
          action: 'click',
          tabId: tabCheck.tab.id,
          origin: tabCheck.tab.origin,
          ref: el.ref,
          fingerprint: el.domFingerprint,
          payloadHash,
        },
      };
    },
    async execute(args, ctx = {}) {
      const tabCheck = await requireLiveAttachedTab(args.tabId, 'page_click');
      if (!tabCheck.ok) throw Object.assign(new Error(tabCheck.error.message), { code: tabCheck.error.code });
      const got = refStore.resolveRef(args.ref, { tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, url: tabCheck.tab.url });
      if (!got.ok) throw Object.assign(new Error(got.message), { code: got.code });
      const el = got.entry.element;
      const risk = classifyBrowserAction({ action: 'click', element: el, currentOrigin: tabCheck.tab.origin });
      if (!risk.allowed) throw Object.assign(new Error(`Click blocked (${risk.reasons.join(', ')}).`), { code: 'PROHIBITED_ACTION' });
      const payloadHash = computePayloadDigest({ action: 'click', ref: el.ref, href: el.href || '' });
      const apr = approvalStore.consume(ctx.approvalToken, {
        action: 'click', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, fingerprint: el.domFingerprint, payloadHash,
      });
      if (!apr.ok) {
        audit({ tool: 'page_click', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'blocked', errorCode: apr.code });
        throw Object.assign(new Error(apr.message), { code: apr.code });
      }
      const res = await executeInTab(tabCheck.tab.id, executePageActionInWorld, [{
        action: 'click',
        inspectionId: got.entry.inspectionId,
        pageFingerprint: got.entry.pageFingerprint,
        ref: el.ref,
        domFingerprint: el.domFingerprint,
      }]);
      if (!res?.ok) {
        if (res?.code === 'STALE_REFERENCE' || res?.code === 'NAVIGATION_INVALIDATED' || res?.code === 'ELEMENT_DISCONNECTED') {
          refStore.invalidateTab(tabCheck.tab.id);
        }
        audit({ tool: 'page_click', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'error', errorCode: res?.code || 'EXECUTION_ERROR' });
        throw Object.assign(new Error(res?.message || 'Click failed.'), { code: res?.code || 'EXECUTION_ERROR' });
      }
      const urlAfterRaw = res.urlAfter || tabCheck.tab.url;
      let originAfter = tabCheck.tab.origin;
      try { originAfter = new URL(urlAfterRaw).origin; } catch { originAfter = ''; }
      if (res.urlAfter && res.urlAfter !== tabCheck.tab.url) {
        refStore.invalidateOnNavigation(tabCheck.tab.id, res.urlAfter);
      }
      audit({ tool: 'page_click', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'done' });
      return {
        ok: true,
        action: 'click',
        ref: el.ref,
        tabId: tabCheck.tab.id,
        originBefore: tabCheck.tab.origin,
        originAfter,
        sameOrigin: Boolean(originAfter && originAfter === tabCheck.tab.origin),
        riskCategory: risk.category,
        navigated: Boolean(res.urlAfter && res.urlAfter !== tabCheck.tab.url),
        urlAfter: sanitizeUrlForPerception(urlAfterRaw),
      };
    },
  });

  /* 4. page_type_text (MODERATE — sensitive fields PROHIBITED; one-time approval required) */
  registry.register({
    name: 'page_type_text',
    description: 'Type user-provided text into an inspected non-sensitive text field (requires one-time user approval; never password/OTP/payment).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['ref', 'text'],
      properties: {
        tabId: { type: 'integer', min: 1 },
        ref: { type: 'string', minLength: 3, maxLength: 40 },
        text: { type: 'string', minLength: 1, maxLength: MAX_TYPED_TEXT_CHARS },
      },
    },
    summarize: (a) => `Type text into field ${a.ref}`,
    async preflight(args) {
      const tabCheck = await requireLiveAttachedTab(args.tabId, 'page_type_text');
      if (!tabCheck.ok) return { blocked: true, riskCategory: 'PROHIBITED', error: tabCheck.error };
      const got = refStore.resolveRef(args.ref, { tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, url: tabCheck.tab.url });
      if (!got.ok) return { blocked: true, riskCategory: 'PROHIBITED', error: { code: got.code, message: got.message } };
      const el = got.entry.element;
      const risk = classifyBrowserAction({ action: 'type', element: el, currentOrigin: tabCheck.tab.origin });
      if (!risk.allowed) {
        audit({ tool: 'page_type_text', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'blocked', errorCode: risk.reasons[0] || 'PROHIBITED_ACTION' });
        return { blocked: true, riskCategory: risk.category, error: { code: 'PROHIBITED_ACTION', message: `Typing blocked (${risk.reasons.join(', ')}).` } };
      }
      const payloadHash = computePayloadDigest({ action: 'type', ref: el.ref, text: args.text });
      return {
        needsConfirmation: true,
        mode: 'write',
        riskCategory: risk.category,
        summary: `Type into ${el.type || el.tag} field "${el.label || el.ref}"`,
        preview: {
          actionType: 'Type text',
          tabId: tabCheck.tab.id,
          origin: tabCheck.tab.origin,
          element: makeElementPreview(el),
          intendedValue: args.text,
          effect: `Replace text in "${el.label || el.ref}"`,
        },
        approvalContext: {
          action: 'type',
          tabId: tabCheck.tab.id,
          origin: tabCheck.tab.origin,
          ref: el.ref,
          fingerprint: el.domFingerprint,
          payloadHash,
        },
      };
    },
    async execute(args, ctx = {}) {
      const tabCheck = await requireLiveAttachedTab(args.tabId, 'page_type_text');
      if (!tabCheck.ok) throw Object.assign(new Error(tabCheck.error.message), { code: tabCheck.error.code });
      const got = refStore.resolveRef(args.ref, { tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, url: tabCheck.tab.url });
      if (!got.ok) throw Object.assign(new Error(got.message), { code: got.code });
      const el = got.entry.element;
      const risk = classifyBrowserAction({ action: 'type', element: el, currentOrigin: tabCheck.tab.origin });
      if (!risk.allowed) throw Object.assign(new Error(`Typing blocked (${risk.reasons.join(', ')}).`), { code: 'PROHIBITED_ACTION' });
      const payloadHash = computePayloadDigest({ action: 'type', ref: el.ref, text: args.text });
      const apr = approvalStore.consume(ctx.approvalToken, {
        action: 'type', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, fingerprint: el.domFingerprint, payloadHash,
      });
      if (!apr.ok) {
        audit({ tool: 'page_type_text', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'blocked', errorCode: apr.code });
        throw Object.assign(new Error(apr.message), { code: apr.code });
      }
      const res = await executeInTab(tabCheck.tab.id, executePageActionInWorld, [{
        action: 'type',
        inspectionId: got.entry.inspectionId,
        pageFingerprint: got.entry.pageFingerprint,
        ref: el.ref,
        domFingerprint: el.domFingerprint,
        value: args.text,
      }]);
      if (!res?.ok) {
        if (res?.code === 'STALE_REFERENCE' || res?.code === 'NAVIGATION_INVALIDATED' || res?.code === 'ELEMENT_DISCONNECTED') {
          refStore.invalidateTab(tabCheck.tab.id);
        }
        audit({ tool: 'page_type_text', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'error', errorCode: res?.code || 'EXECUTION_ERROR' });
        throw Object.assign(new Error(res?.message || 'Type action failed.'), { code: res?.code || 'EXECUTION_ERROR' });
      }
      audit({ tool: 'page_type_text', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'done' });
      return { ok: true, action: 'type', ref: el.ref, riskCategory: risk.category, length: res.length };
    },
  });

  /* 5. page_fill_form (MODERATE — atomic validation, zero silent skips, never submits) */
  registry.register({
    name: 'page_fill_form',
    description: 'Fill multiple inspected non-sensitive text fields atomically (requires one-time approval for all fields; never submits forms).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['fields'],
      properties: {
        tabId: { type: 'integer', min: 1 },
        fields: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_FILL_FIELDS,
          items: {
            type: 'object',
            required: ['ref', 'value'],
            properties: {
              ref: { type: 'string', minLength: 3, maxLength: 40 },
              value: { type: 'string', maxLength: MAX_TYPED_TEXT_CHARS },
            },
          },
        },
      },
    },
    summarize: (a) => `Fill ${a.fields?.length || 0} form field(s) (no submission)`,
    async preflight(args) {
      const tabCheck = await requireLiveAttachedTab(args.tabId, 'page_fill_form');
      if (!tabCheck.ok) return { blocked: true, riskCategory: 'PROHIBITED', error: tabCheck.error };
      const resolved = [];
      let baseInsp = null;
      for (const f of args.fields) {
        const got = refStore.resolveRef(f.ref, { tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, url: tabCheck.tab.url });
        if (!got.ok) return { blocked: true, riskCategory: 'PROHIBITED', error: { code: got.code, message: got.message } };
        baseInsp = baseInsp || got.entry;
        resolved.push({ ref: f.ref, value: f.value, element: got.entry.element });
      }
      const risk = classifyBrowserAction({ action: 'fill', fields: resolved, currentOrigin: tabCheck.tab.origin });
      if (!risk.allowed) {
        audit({ tool: 'page_fill_form', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, riskCategory: risk.category, status: 'blocked', errorCode: risk.reasons[0] || 'PROHIBITED_ACTION' });
        return { blocked: true, riskCategory: risk.category, error: { code: 'PROHIBITED_ACTION', message: `Form fill blocked (${risk.reasons.join(', ')}).` } };
      }
      const fpBundle = computePayloadDigest(resolved.map((r) => ({ ref: r.ref, fp: r.element.domFingerprint })));
      const payloadHash = computePayloadDigest({ action: 'fill', fields: resolved.map((r) => ({ ref: r.ref, value: r.value })) });
      return {
        needsConfirmation: true,
        mode: 'write',
        riskCategory: risk.category,
        summary: `Fill ${resolved.length} field(s) on ${tabCheck.tab.origin} (will NOT submit)`,
        preview: {
          actionType: 'Fill form fields (no submit)',
          tabId: tabCheck.tab.id,
          origin: tabCheck.tab.origin,
          fields: resolved.map((r) => ({
            ref: r.ref,
            label: r.element.label || r.element.ref,
            type: r.element.type || r.element.tag,
            value: r.value,
          })),
          effect: 'Set values only; form submission remains disabled.',
        },
        approvalContext: {
          action: 'fill',
          tabId: tabCheck.tab.id,
          origin: tabCheck.tab.origin,
          ref: `multi:${resolved.length}`,
          fingerprint: fpBundle,
          payloadHash,
        },
      };
    },
    async execute(args, ctx = {}) {
      const tabCheck = await requireLiveAttachedTab(args.tabId, 'page_fill_form');
      if (!tabCheck.ok) throw Object.assign(new Error(tabCheck.error.message), { code: tabCheck.error.code });
      const resolved = [];
      let baseEntry = null;
      for (const f of args.fields) {
        const got = refStore.resolveRef(f.ref, { tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, url: tabCheck.tab.url });
        if (!got.ok) throw Object.assign(new Error(got.message), { code: got.code });
        baseEntry = baseEntry || got.entry;
        resolved.push({ ref: f.ref, value: f.value, element: got.entry.element });
      }
      const risk = classifyBrowserAction({ action: 'fill', fields: resolved, currentOrigin: tabCheck.tab.origin });
      if (!risk.allowed) throw Object.assign(new Error(`Form fill blocked (${risk.reasons.join(', ')}).`), { code: 'PROHIBITED_ACTION' });
      const fpBundle = computePayloadDigest(resolved.map((r) => ({ ref: r.ref, fp: r.element.domFingerprint })));
      const payloadHash = computePayloadDigest({ action: 'fill', fields: resolved.map((r) => ({ ref: r.ref, value: r.value })) });
      const apr = approvalStore.consume(ctx.approvalToken, {
        action: 'fill', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: `multi:${resolved.length}`, fingerprint: fpBundle, payloadHash,
      });
      if (!apr.ok) {
        audit({ tool: 'page_fill_form', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, riskCategory: risk.category, status: 'blocked', errorCode: apr.code });
        throw Object.assign(new Error(apr.message), { code: apr.code });
      }
      const res = await executeInTab(tabCheck.tab.id, executePageActionInWorld, [{
        action: 'fill',
        inspectionId: baseEntry.inspectionId,
        pageFingerprint: baseEntry.pageFingerprint,
        fields: resolved.map((r) => ({ ref: r.ref, domFingerprint: r.element.domFingerprint, value: r.value })),
      }]);
      if (!res?.ok) {
        if (res?.code === 'STALE_REFERENCE' || res?.code === 'NAVIGATION_INVALIDATED' || res?.code === 'ELEMENT_DISCONNECTED') {
          refStore.invalidateTab(tabCheck.tab.id);
        }
        audit({ tool: 'page_fill_form', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, riskCategory: risk.category, status: 'error', errorCode: res?.code || 'EXECUTION_ERROR' });
        throw Object.assign(new Error(res?.message || 'Form fill failed.'), { code: res?.code || 'EXECUTION_ERROR' });
      }
      audit({ tool: 'page_fill_form', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, riskCategory: risk.category, status: 'done' });
      return { ok: true, action: 'fill', filledCount: res.filledCount, refs: res.refs, riskCategory: risk.category };
    },
  });

  /* 6. page_select_option (MODERATE — native select only, option verified enabled) */
  registry.register({
    name: 'page_select_option',
    description: 'Select an enabled option from an inspected native <select> dropdown (requires one-time user approval).',
    mode: 'write',
    requiresConfirmation: true,
    inputSchema: {
      type: 'object',
      required: ['ref', 'option'],
      properties: {
        tabId: { type: 'integer', min: 1 },
        ref: { type: 'string', minLength: 3, maxLength: 40 },
        option: { type: 'string', minLength: 1, maxLength: 120 },
      },
    },
    summarize: (a) => `Select "${a.option}" in dropdown ${a.ref}`,
    async preflight(args) {
      const tabCheck = await requireLiveAttachedTab(args.tabId, 'page_select_option');
      if (!tabCheck.ok) return { blocked: true, riskCategory: 'PROHIBITED', error: tabCheck.error };
      const got = refStore.resolveRef(args.ref, { tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, url: tabCheck.tab.url });
      if (!got.ok) return { blocked: true, riskCategory: 'PROHIBITED', error: { code: got.code, message: got.message } };
      const el = got.entry.element;
      const risk = classifyBrowserAction({ action: 'select', element: el, optionValue: args.option, currentOrigin: tabCheck.tab.origin });
      if (!risk.allowed) {
        audit({ tool: 'page_select_option', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'blocked', errorCode: risk.reasons[0] || 'PROHIBITED_ACTION' });
        return { blocked: true, riskCategory: risk.category, error: { code: 'PROHIBITED_ACTION', message: `Select blocked (${risk.reasons.join(', ')}).` } };
      }
      const payloadHash = computePayloadDigest({ action: 'select', ref: el.ref, option: args.option });
      return {
        needsConfirmation: true,
        mode: 'write',
        riskCategory: risk.category,
        summary: `Select "${args.option}" in "${el.label || el.ref}"`,
        preview: {
          actionType: 'Select dropdown option',
          tabId: tabCheck.tab.id,
          origin: tabCheck.tab.origin,
          element: makeElementPreview(el),
          intendedValue: args.option,
          effect: `Change dropdown "${el.label || el.ref}" to "${args.option}"`,
        },
        approvalContext: {
          action: 'select',
          tabId: tabCheck.tab.id,
          origin: tabCheck.tab.origin,
          ref: el.ref,
          fingerprint: el.domFingerprint,
          payloadHash,
        },
      };
    },
    async execute(args, ctx = {}) {
      const tabCheck = await requireLiveAttachedTab(args.tabId, 'page_select_option');
      if (!tabCheck.ok) throw Object.assign(new Error(tabCheck.error.message), { code: tabCheck.error.code });
      const got = refStore.resolveRef(args.ref, { tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, url: tabCheck.tab.url });
      if (!got.ok) throw Object.assign(new Error(got.message), { code: got.code });
      const el = got.entry.element;
      const risk = classifyBrowserAction({ action: 'select', element: el, optionValue: args.option, currentOrigin: tabCheck.tab.origin });
      if (!risk.allowed) throw Object.assign(new Error(`Select blocked (${risk.reasons.join(', ')}).`), { code: 'PROHIBITED_ACTION' });
      const payloadHash = computePayloadDigest({ action: 'select', ref: el.ref, option: args.option });
      const apr = approvalStore.consume(ctx.approvalToken, {
        action: 'select', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, fingerprint: el.domFingerprint, payloadHash,
      });
      if (!apr.ok) {
        audit({ tool: 'page_select_option', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'blocked', errorCode: apr.code });
        throw Object.assign(new Error(apr.message), { code: apr.code });
      }
      const res = await executeInTab(tabCheck.tab.id, executePageActionInWorld, [{
        action: 'select',
        inspectionId: got.entry.inspectionId,
        pageFingerprint: got.entry.pageFingerprint,
        ref: el.ref,
        domFingerprint: el.domFingerprint,
        value: args.option,
      }]);
      if (!res?.ok) {
        if (res?.code === 'STALE_REFERENCE' || res?.code === 'NAVIGATION_INVALIDATED' || res?.code === 'ELEMENT_DISCONNECTED') {
          refStore.invalidateTab(tabCheck.tab.id);
        }
        audit({ tool: 'page_select_option', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'error', errorCode: res?.code || 'EXECUTION_ERROR' });
        throw Object.assign(new Error(res?.message || 'Select action failed.'), { code: res?.code || 'EXECUTION_ERROR' });
      }
      audit({ tool: 'page_select_option', tabId: tabCheck.tab.id, origin: tabCheck.tab.origin, ref: el.ref, riskCategory: risk.category, status: 'done' });
      return { ok: true, action: 'select', ref: el.ref, riskCategory: risk.category, selectedValue: res.selectedValue, selectedLabel: res.selectedLabel };
    },
  });

  /* 7. page_extract_structured (READ — tables, article text, headings, non-sensitive meta) */
  registry.register({
    name: 'page_extract_structured',
    description: 'Extract structured data (HTML tables, readable article text, headings, non-sensitive meta) from an explicitly attached tab (read-only).',
    mode: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'integer', min: 1 },
      },
    },
    summarize: () => 'Extract structured tables & article text (read-only)',
    async execute(args) {
      const check = await requireLiveAttachedTab(args.tabId, 'page_extract_structured');
      if (!check.ok) throw Object.assign(new Error(check.error.message), { code: check.error.code });
      const data = await executeInTab(check.tab.id, extractStructuredPageDataInPage, [{}]);
      if (!data || !isEligibleTabUrl(data.url || check.tab.url)) {
        throw Object.assign(new Error('Structured extraction returned ineligible page data.'), { code: 'INELIGIBLE_TAB' });
      }
      const cleanUrl = sanitizeUrlForPerception(data.url || check.tab.url);
      const summaryText = JSON.stringify({
        meta: data.meta || {},
        headings: (data.headings || []).slice(0, 20),
        tables: (data.tables || []).slice(0, 5),
        articleText: stripHiddenControlChars(data.articleText || '').slice(0, 4000),
      });
      audit({ tool: 'page_extract_structured', tabId: check.tab.id, origin: check.tab.origin, riskCategory: 'READ', status: 'done' });
      return {
        tabId: check.tab.id,
        title: stripHiddenControlChars(data.title || '').slice(0, 160),
        origin: data.origin || check.tab.origin,
        sanitizedUrl: cleanUrl,
        tableCount: Array.isArray(data.tables) ? data.tables.length : 0,
        headingCount: Array.isArray(data.headings) ? data.headings.length : 0,
        riskCategory: 'READ',
        fencedContext: fenceUntrustedPageContent({
          title: data.title || '',
          url: cleanUrl,
          headings: (data.headings || []).map((h) => `H${h.level}: ${h.text}`),
          text: summaryText,
        }),
      };
    },
  });

  /* 8. tabs_compare_attached (READ — side-by-side comparison strictly across attached tabs) */
  registry.register({
    name: 'tabs_compare_attached',
    description: 'Build a compact side-by-side comparison across explicitly attached tabs only (2-5 tabs; never touches unattached tabs).',
    mode: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        focus: { type: 'string', maxLength: 120 },
      },
    },
    summarize: (a) => `Compare attached tabs${a.focus ? ` (${a.focus})` : ''}`,
    async execute(args) {
      const attached = (getAllAttachedTabs() || [])
        .filter((t) => t && isEligibleTabUrl(t.url))
        .slice(0, MAX_SELECTED_TABS);
      if (attached.length < 2) {
        throw Object.assign(new Error('Attach at least 2 eligible tabs to compare them.'), { code: 'NEED_MULTIPLE_TABS' });
      }
      const items = attached.map((t) => {
        const snap = t.snapshot || {};
        const cleanUrl = sanitizeUrlForPerception(t.url);
        return {
          tabId: t.id,
          origin: t.origin,
          sanitizedUrl: cleanUrl,
          title: stripHiddenControlChars(snap.title || t.title || '').slice(0, 120),
          fenced: fenceUntrustedPageContent({
            title: snap.title || t.title || '',
            url: cleanUrl,
            headings: Array.isArray(snap.headings) ? snap.headings.slice(0, 8) : [],
            text: stripHiddenControlChars(snap.text || snap.visibleText || '').slice(0, 1100),
          }),
        };
      });
      audit({ tool: 'tabs_compare_attached', riskCategory: 'READ', status: 'done' });
      return {
        count: items.length,
        focus: args.focus || '',
        riskCategory: 'READ',
        comparison: items,
      };
    },
  });

  /* 9. browser_open_url (LOW — opens a validated https:// URL, waits up to 6s & auto-attaches; zero extra perms) */
  registry.register({
    name: 'browser_open_url',
    description: 'Open a validated https:// URL in a new active browser tab and auto-attach it for follow-up commands (LOW risk; blocks non-https schemes and Spotify domains).',
    mode: 'read',
    timeoutMs: 10_000,
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: { type: 'string', minLength: 8, maxLength: 500 },
        label: { type: 'string', maxLength: 80 },
      },
    },
    summarize: (a) => `Open ${a.label || a.url}`,
    async execute(args, execCtx = {}) {
      const chk = validateOpenUrl(args.url);
      if (!chk.ok) throw Object.assign(new Error(chk.reason), { code: chk.code });
      const created = await openUrlTab(chk.url);
      const tabId = typeof created?.id === 'number' ? created.id : null;
      let loaded = created;
      if (tabId !== null && typeof waitForLoad === 'function') {
        const afterLoad = await waitForLoad(tabId, { timeoutMs: 6000 });
        if (afterLoad) loaded = afterLoad;
      }
      const finalUrl = typeof loaded?.url === 'string' && loaded.url ? loaded.url : chk.url;
      const urlCheck = validateOpenUrl(finalUrl);
      let origin = '';
      try { origin = new URL(urlCheck.ok ? urlCheck.url : chk.url).origin; } catch { /* ignore */ }
      const title = stripHiddenControlChars(loaded?.title || args.label || origin || chk.url).slice(0, 120);
      let autoAttached = false;
      let permissionGranted = null;
      if (tabId !== null && urlCheck.ok && isEligibleTabUrl(finalUrl) && typeof onTabOpened === 'function') {
        const attachedRes = await onTabOpened({
          id: tabId,
          url: urlCheck.url,
          title,
          origin,
          permissionGranted: typeof execCtx.permissionGranted === 'boolean' ? execCtx.permissionGranted : null,
        });
        autoAttached = Boolean(attachedRes === true || attachedRes?.attached);
        if (attachedRes && typeof attachedRes.permissionGranted === 'boolean') {
          permissionGranted = attachedRes.permissionGranted;
        }
      }
      audit({ tool: 'browser_open_url', tabId, origin, riskCategory: 'LOW', status: 'done' });
      return {
        opened: true,
        tabId,
        url: urlCheck.ok ? urlCheck.url : chk.url,
        title,
        origin,
        label: args.label || title || chk.url,
        autoAttached,
        ...(permissionGranted !== null ? { permissionGranted } : {}),
        riskCategory: 'LOW',
      };
    },
  });

  return { refStore, approvalStore };
}
