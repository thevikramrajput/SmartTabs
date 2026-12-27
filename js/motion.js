// Small motion helpers so layout changes glide instead of jumping.
const SPRING = 'cubic-bezier(.3, 1.25, .45, 1)';
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const rectOf = (el) => {
  if (!el.isConnected || el.closest('[hidden]')) return null;
  const r = el.getBoundingClientRect();
  return r.width || r.height ? r : null;
};

/**
 * FLIP: remember where elements are, run `mutate`, then animate each element
 * from its old spot to its new one. Elements that weren't there before fade in.
 * `key` matches old and new elements when the DOM is rebuilt.
 */
export function measure(els, key = (el) => el) {
  const m = new Map();
  for (const el of els) { const r = rectOf(el); if (r) m.set(key(el), r); }
  return m;
}

const zoomOf = (el) => {
  const z = parseFloat(getComputedStyle(el).zoom);
  return Number.isFinite(z) && z > 0 ? z : 1;
};

export function play(before, els, { key = (el) => el, enter = true, duration = 560 } = {}) {
  if (reducedMotion()) return;
  for (const el of els) {
    const a = rectOf(el);
    if (!a) continue;
    const b = before.get(key(el));
    if (b) {
      const z = zoomOf(el);
      const dx = (b.left - a.left) / z, dy = (b.top - a.top) / z;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
        { duration, easing: SPRING, composite: 'add' });
    } else if (enter) {
      el.animate([{ opacity: 0, transform: 'translateY(8px) scale(.94)' }, { opacity: 1, transform: 'none' }],
        { duration: 460, easing: SPRING, fill: 'backwards' });
    }
  }
}

export async function flip(getEls, mutate, opts = {}) {
  const before = measure(getEls(), opts.key);
  await mutate();
  play(before, getEls(), opts);
}

/** Fade and shrink an element away; resolves when it's gone from view. */
export function exit(el, { duration = 280 } = {}) {
  if (reducedMotion() || !el.isConnected) return Promise.resolve();
  return el.animate([{ opacity: 1, transform: 'none', filter: 'none' }, { opacity: 0, transform: 'scale(.9)', filter: 'blur(3px)' }],
    { duration, easing: 'cubic-bezier(.4, 0, .6, 1)', fill: 'forwards' }).finished.catch(() => {});
}

/**
 * Compute transform-origin on a floating panel from the trigger button's bounding rect.
 */
export function setOriginFromTrigger(panelEl, triggerEl) {
  if (!panelEl || !triggerEl || typeof triggerEl.getBoundingClientRect !== 'function') return;
  const pr = panelEl.getBoundingClientRect();
  const tr = triggerEl.getBoundingClientRect();
  if (!pr.width || !pr.height || !tr.width || !tr.height) return;
  const ox = Math.max(0, Math.min(pr.width, tr.left + tr.width / 2 - pr.left));
  const oy = Math.max(0, Math.min(pr.height, tr.top + tr.height / 2 - pr.top));
  panelEl.style.transformOrigin = `${Math.round(ox)}px ${Math.round(oy)}px`;
}

/**
 * Glide a shared active-indicator pill to match targetEl inside containerEl.
 */
export function positionSlidingPill(pillEl, targetEl, containerEl) {
  if (!pillEl || !targetEl || !containerEl) return;
  let x = 0;
  let y = 0;
  let w = 0;
  let h = 0;
  // Prefer layout offsets when target shares container as offsetParent so scroll & modal scale never drift.
  if (targetEl.offsetParent === containerEl) {
    x = targetEl.offsetLeft;
    y = targetEl.offsetTop;
    w = targetEl.offsetWidth;
    h = targetEl.offsetHeight;
  } else {
    const cr = containerEl.getBoundingClientRect();
    const tr = targetEl.getBoundingClientRect();
    x = tr.left - cr.left + (containerEl.scrollLeft || 0);
    y = tr.top - cr.top + (containerEl.scrollTop || 0);
    w = tr.width;
    h = tr.height;
  }
  if (!w || !h) {
    pillEl.style.opacity = '0';
    return;
  }
  pillEl.style.opacity = '1';
  pillEl.style.width = `${Math.round(w)}px`;
  pillEl.style.height = `${Math.round(h)}px`;
  pillEl.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}

/**
 * Pointer-tracking spotlight border: writes --mx and --my via throttled pointermove.
 */
export function attachSpotlight(root, selector) {
  if (!root || reducedMotion()) return () => {};
  let raf = 0;
  let lastEv = null;
  const onMove = (e) => {
    lastEv = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const ev = lastEv;
      if (!ev) return;
      const card = ev.target?.closest?.(selector);
      if (!card || !root.contains(card)) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${Math.round(ev.clientX - r.left)}px`);
      card.style.setProperty('--my', `${Math.round(ev.clientY - r.top)}px`);
    });
  };
  root.addEventListener('pointermove', onMove, { passive: true });
  return () => {
    root.removeEventListener('pointermove', onMove);
    if (raf) cancelAnimationFrame(raf);
  };
}

/**
 * Subtle clamped elastic overscroll rubber-band on wheel edges (disabled under reduced-motion).
 */
export function attachRubberBand(scrollEl, targetEl = scrollEl) {
  if (!scrollEl || !targetEl || reducedMotion()) return () => {};
  let offset = 0;
  let snapTimer = 0;
  const snapBack = () => {
    offset = 0;
    targetEl.style.transition = 'transform 340ms cubic-bezier(0.22, 1, 0.36, 1)';
    targetEl.style.transform = 'translate3d(0, 0, 0)';
  };
  const onWheel = (e) => {
    if (reducedMotion()) return;
    if (scrollEl.scrollHeight <= scrollEl.clientHeight + 2) return;
    const atTop = scrollEl.scrollTop <= 0 && e.deltaY < 0;
    const atBottom = scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 1 && e.deltaY > 0;
    if (!atTop && !atBottom) {
      if (offset !== 0) snapBack();
      return;
    }
    const push = Math.max(-12, Math.min(12, -e.deltaY * 0.14));
    offset = Math.max(-18, Math.min(18, offset * 0.65 + push));
    targetEl.style.transition = 'none';
    targetEl.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;
    clearTimeout(snapTimer);
    snapTimer = setTimeout(snapBack, 90);
  };
  scrollEl.addEventListener('wheel', onWheel, { passive: true });
  return () => {
    scrollEl.removeEventListener('wheel', onWheel);
    clearTimeout(snapTimer);
    targetEl.style.transform = '';
    targetEl.style.transition = '';
  };
}
