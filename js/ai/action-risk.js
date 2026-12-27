// Centralized trusted action-risk classification, sensitive-field detection,
// URL sanitization, and one-time contextual approval tokens (Phase 4.5D).
// Security invariants:
// - The model can NEVER choose or downgrade an action's risk category.
// - Prohibited actions (form submission, password/OTP/payment entry, purchases,
//   sending messages/emails/posts, deleting records/accounts, file uploads/downloads,
//   installations, legal agreements, CAPTCHA bypass, arbitrary JS) are HARD-BLOCKED.
// - Approvals are explicit, contextual, short-lived, and strictly one-time.

export const RISK_CATEGORIES = Object.freeze({
  READ: 'READ',
  LOW: 'LOW',
  MODERATE: 'MODERATE',
  HIGH: 'HIGH',
  PROHIBITED: 'PROHIBITED',
});

export const APPROVAL_TTL_MS = 60_000;

const SENSITIVE_QUERY_KEY_RE = /^(token|access_?token|refresh_?token|id_?token|auth|authorization|code|oauth_?code|state|nonce|sig|signature|key|api_?key|secret|client_?secret|password|passwd|pwd|otp|mfa|totp|pin|session|session_?id|sid|jwt|csrf|xsrf|email|ssn|card|cvv|cvc|iban|account)$/i;

const SENSITIVE_AUTOCOMPLETE_RE = /(current-password|new-password|one-time-code|cc-|credit-card|transaction-amount|transaction-currency)/i;

const SENSITIVE_FIELD_RE = /\b(password|passwd|passcode|pwd|otp|one[-_ ]?time[-_ ]?code|2fa|mfa|totp|authenticator|verification[-_ ]?code|security[-_ ]?(code|answer|question)|recovery[-_ ]?code|credit[-_ ]?card|card[-_ ]?number|debit[-_ ]?card|cvv|cvc|csc|expir(y|ation)|routing[-_ ]?number|iban|swift|ssn|social[-_ ]?security|tax[-_ ]?id|bank[-_ ]?account|api[-_ ]?key|secret[-_ ]?key|private[-_ ]?key|access[-_ ]?token|bearer[-_ ]?token|client[-_ ]?secret|pin[-_ ]?code)\b/i;

const PROHIBITED_TEXT_RE = /\b(place\s+order|buy\s+now|purchase|checkout|check\s+out|complete\s+payment|pay\s+now|confirm\s+payment|make\s+payment|transfer\s+funds|wire\s+transfer|send\s+money|donate\s+now|subscribe\s+now|delete\s+account|close\s+account|deactivate\s+account|permanently\s+delete|remove\s+account|delete\s+file|delete\s+record|send\s+(email|message|dm|reply|sms|text)|post\s+(comment|reply|now|message|update)|publish\s+now|submit\s+(order|form|payment|application|review|comment)|upload\s+file|download\s+file|install\s+(now|extension|software|app)|accept\s+(terms|agreement|contract|policy)|i\s+agree\s+to\s+the\s+terms|sign\s+(contract|agreement|document)|verify\s+(you\s+are\s+human|humanity)|captcha|recaptcha|hcaptcha|turnstile|authorize\s+app|grant\s+access)\b/i;

const HIGH_RISK_TEXT_RE = /\b(submit|delete|remove|send|post|publish|buy|pay|checkout|check\s+out|purchase|confirm|agree|unsubscribe|revoke|disconnect|log\s*out|sign\s*out|erase|destroy|transfer)\b/i;

const BENIGN_CONTROL_RE = /\b(play|pause|mute|unmute|fullscreen|full\s+screen|theater|theatre|captions|subtitles|next|previous|prev|replay|skip|volume|seek|settings|search|filter|sort|expand|collapse|show\s+more|show\s+less|close|dismiss|menu|back|home|tab)\b/i;

const SAFE_SESSION_BROWSER_TOOLS = new Set([
  'page_click',
  'page_type_text',
  'page_select_option',
  'page_scroll',
  'page_fill_form',
]);

const BLOCKED_HREF_SCHEME_RE = /^(javascript|data|vbscript|blob|file|chrome|chrome-extension|edge|about|devtools|view-source|mailto|tel|sms):/i;
const BLOCKED_HOST_RE = /(^|\.)spotify\.com$/i;

/**
 * Strip sensitive query parameter values and fragments before exposing URLs to the model or UI.
 */
export function sanitizeUrlForPerception(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  const s = rawUrl.trim();
  if (BLOCKED_HREF_SCHEME_RE.test(s)) {
    const scheme = s.slice(0, s.indexOf(':') + 1).toLowerCase();
    return `${scheme}[blocked]`;
  }
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') {
      return `${u.protocol}[blocked]`;
    }
    const cleanParams = new URLSearchParams();
    for (const [k, v] of u.searchParams.entries()) {
      if (SENSITIVE_QUERY_KEY_RE.test(k) || v.length > 64) {
        cleanParams.append(k, '[redacted]');
      } else {
        cleanParams.append(k, v.slice(0, 48));
      }
    }
    const qs = cleanParams.toString();
    const frag = u.hash ? '#[redacted]' : '';
    return `${u.origin}${u.pathname}${qs ? `?${qs}` : ''}${frag}`.slice(0, 320);
  } catch {
    return '[invalid-url]';
  }
}

/**
 * Detect whether a URL points to a different origin than currentOrigin.
 */
export function isExternalNavigation(currentOrigin, href) {
  if (!href || typeof href !== 'string') return false;
  try {
    const u = new URL(href, currentOrigin || undefined);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return true;
    return Boolean(currentOrigin && u.origin !== currentOrigin);
  } catch {
    return true;
  }
}

/**
 * Detect blocked link targets (non-http(s) schemes or Spotify hosts).
 */
export function isBlockedHref(href, currentOrigin = '') {
  if (!href || typeof href !== 'string') return false;
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (BLOCKED_HREF_SCHEME_RE.test(trimmed)) return true;
  try {
    const u = new URL(trimmed, currentOrigin || undefined);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return true;
    if (BLOCKED_HOST_RE.test(u.hostname)) return true;
    return false;
  } catch {
    return true;
  }
}

/**
 * Detect sensitive input fields (password, hidden, file, OTP, payment, security answers, secrets).
 */
export function isSensitiveFieldMeta(meta = {}) {
  const type = String(meta.type || '').toLowerCase();
  if (type === 'password' || type === 'hidden') return true;
  const ac = String(meta.autocomplete || '').toLowerCase();
  if (ac && SENSITIVE_AUTOCOMPLETE_RE.test(ac)) return true;
  const combined = [
    meta.name,
    meta.id,
    meta.label,
    meta.ariaLabel,
    meta.placeholder,
    meta.autocomplete,
  ]
    .filter(Boolean)
    .join(' ');
  return SENSITIVE_FIELD_RE.test(combined);
}

/**
 * Detect explicitly prohibited action labels (payments, sending, deleting, uploads, legal, CAPTCHA).
 */
export function isProhibitedActionText(text) {
  return PROHIBITED_TEXT_RE.test(String(text || ''));
}

/**
 * Classify an inspected DOM element in trusted extension code.
 */
export function classifyElementRisk(meta = {}, { currentOrigin = '' } = {}) {
  const tag = String(meta.tag || '').toLowerCase();
  const type = String(meta.type || '').toLowerCase();
  const textBag = [meta.label, meta.ariaLabel, meta.text, meta.title, meta.name, meta.id].filter(Boolean).join(' ');
  const reasons = [];

  if (tag === 'input' && type === 'file') {
    return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['file_upload_blocked'] };
  }
  if (meta.isSubmitControl || type === 'submit' || type === 'image') {
    return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['form_submission_blocked'] };
  }
  if ((tag === 'input' || tag === 'textarea' || tag === 'select') && (meta.sensitive || isSensitiveFieldMeta(meta))) {
    return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['sensitive_field_blocked'] };
  }
  if (tag === 'a' && meta.rawHref && isBlockedHref(meta.rawHref, currentOrigin)) {
    return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['blocked_link_destination'] };
  }
  if (isProhibitedActionText(textBag)) {
    return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['prohibited_consequential_action'] };
  }
  if (meta.disabled) {
    return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['element_disabled'] };
  }

  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    if (meta.readOnly) {
      return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['element_readonly'] };
    }
    return { category: RISK_CATEGORIES.MODERATE, allowed: true, requiresApproval: true, reasons: ['state_changing_field_edit'] };
  }

  if (tag === 'a' && meta.rawHref) {
    if (isExternalNavigation(currentOrigin, meta.rawHref)) {
      reasons.push('external_navigation');
      return { category: RISK_CATEGORIES.MODERATE, allowed: true, requiresApproval: true, reasons };
    }
    reasons.push('same_origin_navigation');
    return { category: RISK_CATEGORIES.LOW, allowed: true, requiresApproval: true, reasons };
  }

  if (tag === 'button' || meta.role === 'button' || meta.role === 'link') {
    if (HIGH_RISK_TEXT_RE.test(textBag)) {
      reasons.push('high_risk_consequential_action');
      return { category: RISK_CATEGORIES.HIGH, allowed: true, requiresApproval: true, reasons };
    }
    if (BENIGN_CONTROL_RE.test(textBag)) {
      reasons.push('benign_ui_control');
      return { category: RISK_CATEGORIES.LOW, allowed: true, requiresApproval: true, reasons };
    }
    reasons.push('interactive_button_click');
    return { category: RISK_CATEGORIES.MODERATE, allowed: true, requiresApproval: true, reasons };
  }

  return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['unsupported_element_type'] };
}

/**
 * Compute deterministic SHA-like digest string (FNV-1a 64-bit hex) for approval payload binding.
 * Pure synchronous JS so it works identically across Node and extension contexts.
 */
export function computePayloadDigest(obj) {
  const s = JSON.stringify(obj ?? {});
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Classify a concrete browser action call strictly inside trusted extension code.
 */
export function classifyBrowserAction({ action, element = null, fields = null, optionValue = '', currentOrigin = '' }) {
  if (action === 'inspect') {
    return { category: RISK_CATEGORIES.READ, allowed: true, requiresApproval: false, reasons: ['dom_inspection'] };
  }
  if (action === 'scroll') {
    return { category: RISK_CATEGORIES.LOW, allowed: true, requiresApproval: false, reasons: ['bounded_scroll'] };
  }
  if (action === 'click') {
    if (!element) {
      return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['missing_element'] };
    }
    return classifyElementRisk(element, { currentOrigin });
  }
  if (action === 'type') {
    if (!element) {
      return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['missing_element'] };
    }
    const tag = String(element.tag || '').toLowerCase();
    const type = String(element.type || '').toLowerCase();
    const textEligible = tag === 'textarea' || (tag === 'input' && ['', 'text', 'search', 'url', 'tel', 'email', 'number'].includes(type));
    if (!textEligible) {
      return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['not_a_text_field'] };
    }
    const elRisk = classifyElementRisk(element, { currentOrigin });
    if (!elRisk.allowed) return elRisk;
    return { category: RISK_CATEGORIES.MODERATE, allowed: true, requiresApproval: true, reasons: ['text_entry'] };
  }
  if (action === 'select') {
    if (!element || String(element.tag || '').toLowerCase() !== 'select') {
      return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['not_a_select_element'] };
    }
    const elRisk = classifyElementRisk(element, { currentOrigin });
    if (!elRisk.allowed) return elRisk;
    const opts = Array.isArray(element.options) ? element.options : [];
    const hit = opts.find((o) => o && (o.value === optionValue || o.label === optionValue));
    if (!hit) {
      return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['option_not_found'] };
    }
    if (hit.disabled) {
      return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['option_disabled'] };
    }
    return { category: RISK_CATEGORIES.MODERATE, allowed: true, requiresApproval: true, reasons: ['dropdown_selection'] };
  }
  if (action === 'fill') {
    if (!Array.isArray(fields) || !fields.length) {
      return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['empty_fill_fields'] };
    }
    for (const f of fields) {
      const r = classifyBrowserAction({ action: 'type', element: f?.element, currentOrigin });
      if (!r.allowed) {
        return {
          category: RISK_CATEGORIES.PROHIBITED,
          allowed: false,
          requiresApproval: false,
          reasons: [...r.reasons, `blocked_field:${f?.ref || 'unknown'}`],
        };
      }
    }
    return { category: RISK_CATEGORIES.MODERATE, allowed: true, requiresApproval: true, reasons: ['multi_field_form_fill'] };
  }
  return { category: RISK_CATEGORIES.PROHIBITED, allowed: false, requiresApproval: false, reasons: ['unknown_action'] };
}

/**
 * In-memory one-time contextual approval token registry.
 * Tokens are bound to exact { action, tabId, origin, ref, fingerprint, payloadHash }.
 */
export function createApprovalRegistry({ ttlMs = APPROVAL_TTL_MS, now = () => Date.now() } = {}) {
  const entries = new Map();
  let seq = 0;

  function prune() {
    const t = now();
    for (const [k, v] of entries.entries()) {
      if (v.used || t > v.expiresAt) entries.delete(k);
    }
  }

  return {
    issue({ action, tabId, origin, ref = '', fingerprint = '', payloadHash = '' }) {
      prune();
      seq += 1;
      const rand = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Math.random().toString(36).slice(2, 12)}_${seq}`;
      const token = `apr_${rand}`;
      entries.set(token, {
        action: String(action || ''),
        tabId,
        origin: String(origin || ''),
        ref: String(ref || ''),
        fingerprint: String(fingerprint || ''),
        payloadHash: String(payloadHash || ''),
        expiresAt: now() + ttlMs,
        used: false,
      });
      return token;
    },

    consume(token, expected = {}) {
      if (typeof token !== 'string' || !token) {
        return { ok: false, code: 'APPROVAL_MISSING', message: 'One-time approval token is required.' };
      }
      const entry = entries.get(token);
      if (!entry) {
        return { ok: false, code: 'APPROVAL_INVALID', message: 'Approval token is invalid or expired.' };
      }
      if (entry.used) {
        return { ok: false, code: 'APPROVAL_REUSED', message: 'Approval token has already been used.' };
      }
      if (now() > entry.expiresAt) {
        entry.used = true;
        entries.delete(token);
        return { ok: false, code: 'APPROVAL_EXPIRED', message: 'Approval token expired. Please re-approve.' };
      }
      if (
        entry.action !== String(expected.action || '') ||
        entry.tabId !== expected.tabId ||
        entry.origin !== String(expected.origin || '') ||
        entry.ref !== String(expected.ref || '') ||
        entry.fingerprint !== String(expected.fingerprint || '') ||
        entry.payloadHash !== String(expected.payloadHash || '')
      ) {
        return { ok: false, code: 'APPROVAL_MISMATCH', message: 'Approval does not match the requested tab, origin, element, or action.' };
      }
      entry.used = true;
      entries.delete(token);
      return { ok: true };
    },

    clear() {
      entries.clear();
    },

    size: () => {
      prune();
      return entries.size;
    },
  };
}

function isSafeTrustableOrigin(origin) {
  if (typeof origin !== 'string' || !origin.trim()) return false;
  try {
    const u = new URL(origin);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (BLOCKED_HOST_RE.test(u.hostname)) return false;
    return u.origin === origin;
  } catch {
    return false;
  }
}

/**
 * In-memory-only session site-trust store (never persisted to storage or backups).
 */
export function createSessionTrustStore() {
  const origins = new Set();
  return {
    add(origin) {
      if (!isSafeTrustableOrigin(origin)) return false;
      origins.add(origin);
      return true;
    },
    has(origin) {
      return typeof origin === 'string' && origins.has(origin);
    },
    delete(origin) {
      return origins.delete(origin);
    },
    clear() {
      origins.clear();
    },
    list() {
      return [...origins];
    },
    get size() {
      return origins.size;
    },
  };
}

/**
 * Whether an approval request may display the "Allow on <host> (session)" button.
 * Strictly limited to non-destructive LOW / routine MODERATE browser actions on safe origins.
 */
export function canOfferSessionTrust(req = {}) {
  if (!req || typeof req !== 'object') return false;
  const name = String(req.name || '');
  const mode = String(req.mode || '');
  const risk = String(req.riskCategory || '').toUpperCase();
  if (!SAFE_SESSION_BROWSER_TOOLS.has(name)) return false;
  if (mode === 'delete') return false;
  if (risk !== RISK_CATEGORIES.LOW && risk !== RISK_CATEGORIES.MODERATE) return false;
  if (req.preview?.element?.isSubmitControl) return false;
  const origin = String(req.approvalContext?.origin || req.preview?.origin || '').trim();
  return isSafeTrustableOrigin(origin);
}

/**
 * Whether an approval request can auto-approve without showing a blocking modal.
 * NEVER auto-approves DELETE, HIGH, PROHIBITED, form submissions, or widget destructive tools.
 */
export function canAutoApproveAction(req = {}, { sessionTrustedOrigins = null, autoSafeMode = false, agentMode = false } = {}) {
  if (!canOfferSessionTrust(req)) return false;
  const risk = String(req.riskCategory || '').toUpperCase();
  const origin = String(req.approvalContext?.origin || req.preview?.origin || '').trim();
  if (sessionTrustedOrigins && typeof sessionTrustedOrigins.has === 'function' && sessionTrustedOrigins.has(origin)) {
    return true;
  }
  if (autoSafeMode) return true;
  if (agentMode && risk === RISK_CATEGORIES.LOW) return true;
  return false;
}
