// Pure, unit-testable personalisation helpers for DevTab Phase 5:
// - New Tab Favicon validation (raster magic bytes + strict SVG sanitization)
// - Dynamic <link rel="icon"> applier (DevTab Default / Custom Icon / Browser Default)
// - Wallpaper upload validation
// - Safe personalisation reset helpers (never touch tasks, notes, projects, apps, or auth)
// - Lightweight Look Presets (theme, accent, wallpaper blur/brightness, favicon mode, bar style/scale)

export const FAVICON_STORAGE_KEY = 'custom:favicon';
export const DEFAULT_FAVICON_HREF = 'assets/favicon.png';
export const FAVICON_MAX_BYTES = 512 * 1024; // 512 KB
export const WALLPAPER_MAX_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_LOOK_PRESETS = 6;

export const FAVICON_MODES = ['default', 'custom', 'browser'];
const ALLOWED_FAVICON_TYPES = new Set([
  'image/png',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/jpeg',
  'image/webp',
  'image/svg+xml',
]);
const ALLOWED_WALLPAPER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function normalizeFaviconMode(mode) {
  return FAVICON_MODES.includes(mode) ? mode : 'default';
}

export function isSafeFaviconDataUrl(url) {
  if (typeof url !== 'string' || url.length > FAVICON_MAX_BYTES * 1.45) return false;
  return /^data:image\/(png|x-icon|vnd\.microsoft\.icon|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(url);
}

/**
 * Reject active/executable SVG content and external tracking references.
 * Returns { ok: boolean, reason?: string }.
 */
export function validateSvgText(svgText) {
  const s = String(svgText || '').trim();
  if (!s || !/<svg[\s>]/i.test(s) || !/<\/svg>\s*$/i.test(s)) {
    return { ok: false, reason: 'Invalid SVG markup.' };
  }
  const forbidden = [
    [/(<\s*script\b)/i, 'SVG cannot contain <script> tags.'],
    [/(<\s*foreignObject\b)/i, 'SVG cannot contain <foreignObject>.'],
    [/(<\s*(?:iframe|object|embed|applet|link|meta)\b)/i, 'SVG cannot contain embedded active elements.'],
    [/(\son[a-z]+\s*=)/i, 'SVG cannot contain inline event handlers.'],
    [/(javascript:|vbscript:|data\s*:\s*text\/html)/i, 'SVG cannot contain executable URLs.'],
    [/(?:href|xlink:href)\s*=\s*["']\s*https?:/i, 'SVG cannot reference external URLs.'],
    [/@import\b/i, 'SVG cannot contain CSS @import rules.'],
  ];
  for (const [re, reason] of forbidden) {
    if (re.test(s)) return { ok: false, reason };
  }
  return { ok: true };
}

/**
 * Validate raw magic bytes for raster favicon formats (prevents misnamed HTML/JS files).
 */
export function validateRasterMagic(mime, bytes) {
  if (!bytes || bytes.length < 4) return false;
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (mime === 'image/png') {
    return b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  }
  if (mime === 'image/x-icon' || mime === 'image/vnd.microsoft.icon') {
    return b[0] === 0x00 && b[1] === 0x00 && (b[2] === 0x01 || b[2] === 0x02) && b[3] === 0x00;
  }
  if (mime === 'image/jpeg') {
    return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return b.length >= 12
      && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
      && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  }
  return false;
}

/**
 * Validate a favicon file object ({ type, size, name }) and its ArrayBuffer content.
 * Returns { ok: boolean, mime?: string, reason?: string }.
 */
export function validateFaviconBuffer(fileMeta, buffer) {
  if (!fileMeta) return { ok: false, reason: 'No file selected.' };
  const ext = String(fileMeta.name || '').toLowerCase().split('.').pop();
  let mime = String(fileMeta.type || '').toLowerCase();
  if (!mime && ext === 'ico') mime = 'image/x-icon';
  if (!mime && ext === 'svg') mime = 'image/svg+xml';
  if (!mime && ext === 'png') mime = 'image/png';
  if (!mime && (ext === 'jpg' || ext === 'jpeg')) mime = 'image/jpeg';
  if (!mime && ext === 'webp') mime = 'image/webp';

  if (!ALLOWED_FAVICON_TYPES.has(mime)) {
    return { ok: false, reason: 'Choose a PNG, ICO, SVG, JPG, or WebP icon.' };
  }
  const size = Number(fileMeta.size) || (buffer?.byteLength ?? 0);
  if (size <= 0) return { ok: false, reason: 'The selected file is empty.' };
  if (size > FAVICON_MAX_BYTES) return { ok: false, reason: 'Icon must be 512 KB or smaller.' };

  const bytes = new Uint8Array(buffer || new ArrayBuffer(0));
  if (mime === 'image/svg+xml') {
    const text = new TextDecoder('utf-8').decode(bytes);
    const check = validateSvgText(text);
    if (!check.ok) return check;
    return { ok: true, mime };
  }
  if (!validateRasterMagic(mime, bytes)) {
    return { ok: false, reason: 'File content does not match the selected image format.' };
  }
  return { ok: true, mime };
}

/**
 * Validate a wallpaper upload file before passing to createImageBitmap().
 */
export function validateWallpaperFile(fileMeta) {
  if (!fileMeta) return { ok: false, reason: 'No file selected.' };
  const ext = String(fileMeta.name || '').toLowerCase().split('.').pop();
  let mime = String(fileMeta.type || '').toLowerCase();
  if (!mime && (ext === 'jpg' || ext === 'jpeg')) mime = 'image/jpeg';
  if (!mime && ext === 'png') mime = 'image/png';
  if (!mime && ext === 'webp') mime = 'image/webp';
  if (!ALLOWED_WALLPAPER_TYPES.has(mime)) {
    return { ok: false, reason: 'Choose a JPG, PNG, or WebP image.' };
  }
  if (!fileMeta.size || fileMeta.size <= 0) return { ok: false, reason: 'The selected image is empty.' };
  if (fileMeta.size > WALLPAPER_MAX_BYTES) return { ok: false, reason: 'Image must be 25 MB or smaller.' };
  return { ok: true, mime };
}

/**
 * Dynamically apply one of the three New Tab Favicon modes to `doc.head`.
 * - 'default': DevTab Default (assets/favicon.png)
 * - 'custom':  Validated custom data URL (falls back cleanly to default if missing/invalid)
 * - 'browser': Removes custom icon <link> elements so the browser chooses its own fallback
 * Returns the effective applied mode ('default' | 'custom' | 'browser').
 */
export function applyFaviconToHead(doc, mode, customDataUrl = '') {
  if (!doc?.head) return 'default';
  const normalized = normalizeFaviconMode(mode);
  const existing = [...doc.head.querySelectorAll('link[rel~="icon"]')];

  if (normalized === 'browser') {
    for (const el of existing) el.remove();
    return 'browser';
  }

  let href = DEFAULT_FAVICON_HREF;
  let type = 'image/png';
  let effective = 'default';

  if (normalized === 'custom' && isSafeFaviconDataUrl(customDataUrl)) {
    href = customDataUrl;
    const match = customDataUrl.match(/^data:(image\/[^;]+);/);
    type = match ? match[1] : 'image/png';
    effective = 'custom';
  }

  let link = existing[0];
  for (let i = 1; i < existing.length; i++) existing[i].remove();
  if (!link) {
    link = doc.createElement('link');
    link.setAttribute('rel', 'icon');
    doc.head.append(link);
  }
  link.setAttribute('rel', 'icon');
  link.setAttribute('type', type);
  link.setAttribute('href', href);
  return effective;
}

/* ---------------- Safe personalisation resets ---------------- */

export const APPEARANCE_RESET_KEYS = ['theme', 'accentColor', 'faviconMode'];
export const WALLPAPER_RESET_KEYS = ['wallBlur', 'wallBrightness'];
export const SEARCH_RESET_KEYS = ['searchEngine', 'searchApps', 'searchNewTab', 'searchRemember', 'searchAnywhere', 'searchHints'];
export const PERSONALISATION_RESET_KEYS = [
  ...APPEARANCE_RESET_KEYS,
  ...WALLPAPER_RESET_KEYS,
  'barStyle', 'barCount', 'barScale', 'widgetsShown', 'productivityStrip', 'night',
];

/**
 * Copy only the specified default keys into `settings`, leaving all other settings,
 * apps, widgets, tasks, notes, projects, and integrations untouched.
 */
export function resetSettingsKeys(settings, defaults, keys) {
  if (!settings || !defaults || !Array.isArray(keys)) return settings;
  for (const k of keys) {
    if (Object.hasOwn(defaults, k)) settings[k] = defaults[k];
  }
  return settings;
}

/* ---------------- Lightweight Look Presets ---------------- */

export const PRESET_KEYS = ['theme', 'accentColor', 'faviconMode', 'wallBlur', 'wallBrightness', 'barStyle', 'barScale'];

export function createLookPreset(name, settings = {}, existingId = '') {
  const cleanName = String(name || '').trim().slice(0, 28);
  if (!cleanName) return null;
  const values = {};
  for (const k of PRESET_KEYS) {
    if (settings[k] !== undefined) values[k] = settings[k];
  }
  return {
    id: existingId || 'lp_' + Math.random().toString(36).slice(2, 9),
    name: cleanName,
    createdAt: Date.now(),
    values,
  };
}

export function applyLookPreset(settings, preset) {
  if (!settings || !preset?.values || typeof preset.values !== 'object') return false;
  for (const k of PRESET_KEYS) {
    if (Object.hasOwn(preset.values, k)) settings[k] = preset.values[k];
  }
  return true;
}
