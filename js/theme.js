// Shared theme & accent colour helper for DevTab (used by newtab.html and engine.html).
// Preserves dark mode as the default to match existing BetterTab visuals.

export const ACCENT_PRESETS = [
  { id: 'indigo', label: 'Indigo', color: '#6366f1' },
  { id: 'sky', label: 'Sky', color: '#38bdf8' },
  { id: 'emerald', label: 'Emerald', color: '#10b981' },
  { id: 'amber', label: 'Amber', color: '#f59e0b' },
  { id: 'rose', label: 'Rose', color: '#f43f5e' },
  { id: 'neutral', label: 'Neutral', color: '#e2e8f0' },
];

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const systemQuery = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null);

export function normalizeHex(hex, fallback = '#6366f1') {
  const s = String(hex || '').trim();
  if (!HEX.test(s)) return fallback;
  if (s.length === 4) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  return s.toLowerCase();
}

export function resolveTheme(pref = 'dark') {
  if (pref === 'light' || pref === 'dark') return pref;
  return systemQuery()?.matches ? 'light' : 'dark';
}

function rgbOf(hex) {
  const h = normalizeHex(hex).slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Return high-contrast foreground text colour (#0d1214 or #ffffff) for an accent hex. */
export function accentContrast(hex) {
  const [r, g, b] = rgbOf(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.42 ? '#0d1214' : '#ffffff';
}

export function applyTheme(settings = {}) {
  const pref = settings.theme || 'dark';
  const resolved = resolveTheme(pref);
  const accent = normalizeHex(settings.accentColor, '#6366f1');
  const contrast = accentContrast(accent);
  const [r, g, b] = rgbOf(accent);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePref = pref;
  root.style.colorScheme = resolved;
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-contrast', contrast);
  root.style.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
  root.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, ${resolved === 'light' ? '0.14' : '0.2'})`);
  root.style.setProperty('--accent-hover', `color-mix(in srgb, ${accent} 86%, ${resolved === 'light' ? '#000' : '#fff'})`);
  root.style.setProperty('--focus-ring', `rgba(${r}, ${g}, ${b}, 0.55)`);
  return resolved;
}

let watching = false;
export function watchSystemTheme(getSettings) {
  if (watching) return;
  const mq = systemQuery();
  if (!mq) return;
  watching = true;
  const onChange = () => {
    const st = getSettings?.() || {};
    if ((st.theme || 'dark') === 'system') applyTheme(st);
  };
  if (mq.addEventListener) mq.addEventListener('change', onChange);
  else mq.addListener?.(onChange);
}
