// Declarative settings panel.
//
// The panel is built from a schema, so adding a setting is one entry in a list:
//
//   { type: 'toggle', key: 'clock24', label: '24-hour clock' }
//
// Section:  { id, title, icon (svg string), summary(): string, advanced?, items: [...] }
// Items (all accept `advanced: true` to hide them until Advanced is on, and `hint`):
//   toggle   { key | get/set, label, onChange(v) }
//   segment  { key | get/set, label, options: [{ value, label }], onChange(v) }
//   slider   { key | get/set, label, min, max, step, format(v), onChange(v) }  — compact, one line
//   text     { key | get/set, label, placeholder, onChange(v) }               — commits on Enter / blur
//   buttons  { label?, buttons: [{ label, kind: 'primary'|'ghost'|'danger', onClick(btn) }] }
//   custom   { render(el), refresh?(el) }
//   group    { label, items: [...] }   — a collapsible "more" drop-down inside a section
// Any item can also have `when: () => boolean` to show it only when that's true.
//
// `key` reads/writes ctx.settings()[key] and calls ctx.save(). `hint` may be a function.

import { attachRubberBand, positionSlidingPill } from './motion.js';

const CHEVRON = '<svg class="chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M9 6l6 6-6 6"/></svg>';
const SEARCH_ICO = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l4.5 4.5"/></g></svg>';
const CLEAR_ICO = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg>';

export function buildSettings(container, sections, ctx) {
  const refreshers = [];
  const open = new Set(ctx.openSections?.() || [sections[0]?.id]);
  const scrollCache = new Map();
  let lastSavedTab = '';
  try { lastSavedTab = sessionStorage.getItem('smarttabs:lastSettingsTab') || ''; } catch { /* ignore */ }
  let activeId = (lastSavedTab && sections.some((s) => s.id === lastSavedTab)) ? lastSavedTab : (sections[0]?.id || null);
  let searchQuery = '';
  const text = (v) => (typeof v === 'function' ? v() : v) ?? '';

  const binding = (item) => {
    if (item.get) return { get: item.get, set: item.set };
    return {
      get: () => ctx.settings()[item.key],
      set: (v) => { ctx.settings()[item.key] = v; ctx.save(); },
    };
  };
  const commit = (item, b, v) => { b.set(v); item.onChange?.(v); refreshAll(); };

  function row(item, cls = '') {
    const el = document.createElement('div');
    el.className = `s-row ${cls}`.trim();
    if (item.advanced) el.classList.add('adv');
    return el;
  }
  function labelBlock(item) {
    const wrap = document.createElement('div');
    wrap.className = 's-label';
    const t = document.createElement('div');
    t.className = 's-title';
    t.textContent = item.label;
    wrap.append(t);
    if (item.hint) {
      const h = document.createElement('div');
      h.className = 's-hint';
      wrap.append(h);
      refreshers.push(() => { h.textContent = text(item.hint); });
    }
    return wrap;
  }

  const renderers = {
    toggle(item) {
      const b = binding(item);
      const el = row(item);
      const lab = document.createElement('label');
      lab.className = 's-toggle-wrap';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'toggle';
      input.addEventListener('change', () => commit(item, b, input.checked));
      lab.append(labelBlock(item), input);
      el.append(lab);
      refreshers.push(() => { input.checked = !!b.get(); });
      return el;
    },

    segment(item) {
      const b = binding(item);
      const el = row(item);
      const seg = document.createElement('div');
      seg.className = 's-seg';
      seg.setAttribute('role', 'radiogroup');
      seg.setAttribute('aria-label', item.label);
      const btns = item.options.map((o) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'radio');
        btn.textContent = o.label;
        btn.addEventListener('click', () => commit(item, b, o.value));
        seg.append(btn);
        return [o.value, btn];
      });
      el.append(labelBlock(item), seg);
      refreshers.push(() => { const v = b.get(); btns.forEach(([val, btn]) => btn.setAttribute('aria-checked', String(val === v))); });
      return el;
    },

    slider(item) {
      const b = binding(item);
      const el = row(item, 's-slider');
      const lab = document.createElement('label');
      lab.className = 's-slider-label';
      lab.textContent = item.label;
      const input = document.createElement('input');
      input.type = 'range';
      input.min = item.min; input.max = item.max; input.step = item.step ?? 1;
      input.setAttribute('aria-label', item.label);
      const out = document.createElement('output');
      const fmt = item.format || ((v) => String(v));
      const paint = () => {
        input.style.setProperty('--fill', ((input.value - input.min) / (input.max - input.min)) * 100 + '%');
        out.textContent = fmt(+input.value);
      };
      input.addEventListener('input', () => { paint(); b.set(+input.value); item.onChange?.(+input.value); });
      input.addEventListener('change', () => refreshAll());
      el.append(lab, input, out);
      if (item.hint) el.title = text(item.hint);
      refreshers.push(() => { input.value = b.get(); paint(); });
      return el;
    },

    text(item) {
      const b = binding(item);
      const el = row(item, 's-textrow');
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 's-input';
      input.placeholder = item.placeholder || '';
      input.spellcheck = false;
      const go = () => { const v = input.value.trim(); if (v !== (b.get() || '')) commit(item, b, v); };
      input.addEventListener('change', go);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
      el.append(labelBlock(item), input);
      refreshers.push(() => { if (document.activeElement !== input) input.value = b.get() || ''; });
      return el;
    },

    buttons(item) {
      const el = row(item, 's-btnrow');
      if (item.label) el.append(labelBlock(item));
      const box = document.createElement('div');
      box.className = 's-btns';
      for (const spec of item.buttons) {
        const btn = document.createElement(spec.file ? 'label' : 'button');
        if (!spec.file) btn.type = 'button';
        btn.className = `btn sm ${spec.kind || 'ghost'}`;
        btn.textContent = spec.label;
        if (spec.file) {
          const f = document.createElement('input');
          f.type = 'file'; f.accept = spec.accept || ''; f.hidden = true;
          f.addEventListener('change', () => { const file = f.files[0]; f.value = ''; if (file) spec.onFile(file); });
          btn.append(f);
        } else {
          btn.addEventListener('click', () => spec.onClick(btn));
        }
        box.append(btn);
      }
      el.append(box);
      return el;
    },

    custom(item) {
      const el = row(item, 's-custom');
      item.render(el);
      if (item.refresh) refreshers.push(() => item.refresh(el));
      return el;
    },

    group(item) {
      const el = document.createElement('div');
      el.className = 's-group';
      if (item.advanced) el.classList.add('adv');
      const head = document.createElement('button');
      head.type = 'button';
      head.className = 's-group-head';
      head.setAttribute('aria-expanded', 'false');
      head.innerHTML = `<span></span>${CHEVRON}`;
      head.firstChild.textContent = item.label;
      const body = document.createElement('div');
      body.className = 's-collapse';
      const inner = document.createElement('div');
      inner.className = 's-collapse-inner s-group-body';
      item.items.forEach((it) => inner.append(renderItem(it)));
      body.append(inner);
      body.inert = true;
      head.addEventListener('click', () => {
        const isOpen = head.getAttribute('aria-expanded') !== 'true';
        head.setAttribute('aria-expanded', String(isOpen));
        el.classList.toggle('open', isOpen);
        body.inert = !isOpen; // closed drop-downs can't be tabbed into
      });
      el.append(head, body);
      return el;
    },
  };

  function renderItem(it) {
    const el = renderers[it.type](it);
    if (it.when) refreshers.push(() => { el.hidden = !it.when(); });
    // off: shown but faded and out of reach (e.g. clock settings while the clock is small)
    if (it.off) refreshers.push(() => { const off = !!it.off(); el.classList.toggle('s-off', off); el.inert = off; });
    return el;
  }

  container.innerHTML = '';
  const shell = document.createElement('div');
  shell.className = 'sp-shell';

  const sidebar = document.createElement('aside');
  sidebar.className = 'sp-sidebar';
  const searchWrap = document.createElement('div');
  searchWrap.className = 'sp-search-wrap';
  searchWrap.innerHTML = `<span class="sp-search-ico">${SEARCH_ICO}</span><input type="search" class="sp-search" placeholder="Filter settings…" aria-label="Filter settings" autocomplete="off" spellcheck="false"><button type="button" class="sp-search-clear" aria-label="Clear filter" hidden>${CLEAR_ICO}</button>`;
  const searchInput = searchWrap.querySelector('.sp-search');
  const clearBtn = searchWrap.querySelector('.sp-search-clear');

  const nav = document.createElement('nav');
  nav.className = 'sp-nav';
  nav.setAttribute('role', 'tablist');
  nav.setAttribute('aria-label', 'Settings categories');
  nav.setAttribute('aria-orientation', 'vertical');
  const navPill = document.createElement('span');
  navPill.className = 'sp-nav-pill';
  navPill.setAttribute('aria-hidden', 'true');
  nav.append(navPill);
  sidebar.append(searchWrap, nav);

  const pane = document.createElement('div');
  pane.className = 'sp-pane';
  attachRubberBand(pane);
  const noMatch = document.createElement('div');
  noMatch.className = 'sp-no-match';
  noMatch.textContent = 'No matching settings found.';
  noMatch.hidden = true;

  const sectionEls = new Map();
  const navBtns = new Map();

  function syncNavPill() {
    const activeBtn = navBtns.get(activeId);
    if (activeBtn && !activeBtn.hidden) positionSlidingPill(navPill, activeBtn, nav);
    else navPill.style.opacity = '0';
  }

  function selectSection(id) {
    if (!sectionEls.has(id)) return;
    if (activeId) scrollCache.set(activeId, pane.scrollTop);
    activeId = id;
    try { sessionStorage.setItem('smarttabs:lastSettingsTab', id); } catch { /* ignore */ }
    for (const [sid, el] of sectionEls) {
      const on = sid === id;
      el.classList.toggle('is-active', on);
      el.classList.toggle('open', on || !!searchQuery);
      const body = el.querySelector(':scope > .s-collapse');
      const head = el.querySelector(':scope > .s-head');
      if (body) body.inert = !(on || !!searchQuery);
      if (head) head.setAttribute('aria-expanded', String(on || !!searchQuery));
    }
    for (const [sid, btn] of navBtns) {
      btn.setAttribute('aria-selected', String(sid === id));
      btn.tabIndex = sid === id ? 0 : -1;
    }
    const savedScroll = scrollCache.get(id) ?? 0;
    pane.scrollTop = savedScroll;
    ctx.setOpenSections?.([id]);
    requestAnimationFrame(() => { syncNavPill(); tidyHints(pane); });
  }

  function applyFilter() {
    const q = searchInput.value.trim().toLowerCase();
    searchQuery = q;
    clearBtn.hidden = !q;
    pane.classList.toggle('is-searching', !!q);
    let shownSections = 0;
    const showAdv = !!container.closest('dialog.settings')?.classList.contains('show-adv');
    for (const sec of sections) {
      const el = sectionEls.get(sec.id);
      const btn = navBtns.get(sec.id);
      const body = el.querySelector(':scope > .s-collapse');
      const head = el.querySelector(':scope > .s-head');
      if (!q) {
        el.hidden = false;
        el.querySelectorAll('.sp-filtered-out').forEach((r) => r.classList.remove('sp-filtered-out'));
        // Restore any groups temporarily opened to reveal search hits
        el.querySelectorAll('.s-group[data-search-opened]').forEach((grp) => {
          const wasOpen = grp.dataset.searchOpened === 'was-open';
          delete grp.dataset.searchOpened;
          grp.classList.toggle('open', wasOpen);
          const gh = grp.querySelector(':scope > .s-group-head');
          const gb = grp.querySelector(':scope > .s-collapse');
          if (gh) gh.setAttribute('aria-expanded', String(wasOpen));
          if (gb) gb.inert = !wasOpen;
        });
        const on = sec.id === activeId;
        el.classList.toggle('open', on);
        if (body) body.inert = !on;
        if (head) head.setAttribute('aria-expanded', String(on));
        if (btn) btn.hidden = false;
        shownSections++;
        continue;
      }
      const secMatch = sec.title.toLowerCase().includes(q);
      let rowHits = 0;
      const rows = el.querySelectorAll('.s-body > .s-row');
      for (const r of rows) {
        if ((!showAdv && r.classList.contains('adv')) || r.hidden) continue;
        const txt = r.textContent.toLowerCase();
        const hit = secMatch || txt.includes(q);
        r.classList.toggle('sp-filtered-out', !hit);
        if (hit) rowHits++;
      }
      for (const grp of el.querySelectorAll('.s-group')) {
        if (!showAdv && grp.classList.contains('adv')) { grp.classList.add('sp-filtered-out'); continue; }
        let grpHits = 0;
        const gRows = grp.querySelectorAll(':scope > .s-collapse > .s-group-body > .s-row');
        for (const r of gRows) {
          if ((!showAdv && r.classList.contains('adv')) || r.hidden) continue;
          const hit = secMatch || r.textContent.toLowerCase().includes(q);
          r.classList.toggle('sp-filtered-out', !hit);
          if (hit) grpHits++;
        }
        grp.classList.toggle('sp-filtered-out', !secMatch && grpHits === 0);
        if (grpHits > 0 && !secMatch) {
          if (!('searchOpened' in grp.dataset)) grp.dataset.searchOpened = grp.classList.contains('open') ? 'was-open' : 'was-closed';
          grp.classList.add('open');
          const gh = grp.querySelector(':scope > .s-group-head');
          const gb = grp.querySelector(':scope > .s-collapse');
          if (gh) gh.setAttribute('aria-expanded', 'true');
          if (gb) gb.inert = false;
        }
        rowHits += grpHits;
      }
      const visible = secMatch || rowHits > 0;
      el.hidden = !visible || (!showAdv && !!sec.advanced);
      el.classList.toggle('open', !el.hidden);
      if (body) body.inert = el.hidden;
      if (head) head.setAttribute('aria-expanded', String(!el.hidden));
      if (btn) btn.hidden = el.hidden;
      if (!el.hidden) shownSections++;
    }
    noMatch.hidden = !q || shownSections > 0;
    requestAnimationFrame(() => tidyHints(pane));
  }

  for (const sec of sections) {
    const nb = document.createElement('button');
    nb.type = 'button';
    nb.className = 'sp-nav-item';
    nb.id = `sp-tab-${sec.id}`;
    nb.dataset.id = sec.id;
    nb.setAttribute('role', 'tab');
    nb.setAttribute('aria-controls', `sp-panel-${sec.id}`);
    nb.setAttribute('aria-selected', String(sec.id === activeId));
    nb.tabIndex = sec.id === activeId ? 0 : -1;
    if (sec.advanced) nb.classList.add('adv');
    nb.innerHTML = `<span class="sp-nav-ico">${sec.icon || ''}</span><span class="sp-nav-label"></span>${sec.advanced ? '<span class="sp-nav-adv" aria-hidden="true"></span>' : ''}`;
    nb.querySelector('.sp-nav-label').textContent = sec.title;
    nb.addEventListener('click', () => {
      if (searchInput.value) { searchInput.value = ''; applyFilter(); }
      selectSection(sec.id);
    });
    nav.append(nb);
    navBtns.set(sec.id, nb);

    const s = document.createElement('section');
    s.className = 's-section';
    s.id = `sp-panel-${sec.id}`;
    s.dataset.id = sec.id;
    s.setAttribute('role', 'tabpanel');
    s.setAttribute('aria-labelledby', `sp-tab-${sec.id}`);
    if (sec.advanced) s.classList.add('adv');
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 's-head';
    head.innerHTML = `<span class="s-icon">${sec.icon || ''}</span><span class="s-head-text"><span class="s-head-title"></span><span class="s-head-sum"></span></span>${CHEVRON}`;
    head.querySelector('.s-head-title').textContent = sec.title;
    const sum = head.querySelector('.s-head-sum');
    const body = document.createElement('div');
    body.className = 's-collapse';
    const inner = document.createElement('div');
    inner.className = 's-collapse-inner s-body';
    sec.items.forEach((it) => inner.append(renderItem(it)));
    body.append(inner);
    if (sec.summary) refreshers.push(() => { sum.textContent = sec.summary(); });
    s.append(head, body);
    pane.append(s);
    sectionEls.set(sec.id, s);
  }
  pane.append(noMatch);

  nav.addEventListener('keydown', (e) => {
    const showAdv = !!container.closest('dialog.settings')?.classList.contains('show-adv');
    const visible = [...nav.querySelectorAll('.sp-nav-item')].filter((b) => !b.hidden && (showAdv || !b.classList.contains('adv')));
    const i = visible.indexOf(document.activeElement);
    if (i < 0) return;
    let next = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (i + 1) % visible.length;
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (i - 1 + visible.length) % visible.length;
    if (next >= 0) {
      e.preventDefault();
      visible[next].focus();
      selectSection(visible[next].dataset.id);
    }
  });

  let filterT = 0;
  searchInput.addEventListener('input', () => { clearTimeout(filterT); filterT = setTimeout(applyFilter, 60); });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && searchInput.value) { e.stopPropagation(); searchInput.value = ''; applyFilter(); }
  });
  clearBtn.addEventListener('click', () => { searchInput.value = ''; applyFilter(); searchInput.focus(); });

  shell.append(sidebar, pane);
  container.append(shell);

  // Keep open() reference unused warning away if passed
  const initial = (lastSavedTab && sectionEls.has(lastSavedTab))
    ? lastSavedTab
    : ([...open].find((id) => sectionEls.has(id)) || sections[0]?.id);
  if (initial) selectSection(initial);

  function refreshAll() {
    refreshers.forEach((fn) => fn());
    // If active section is an advanced section and Advanced was turned off, return to first visible section
    const dlg = container.closest('dialog.settings');
    const curSec = sections.find((x) => x.id === activeId);
    if (curSec?.advanced && dlg && !dlg.classList.contains('show-adv')) {
      const firstBasic = sections.find((x) => !x.advanced);
      if (firstBasic) selectSection(firstBasic.id);
    }
    if (searchQuery) applyFilter();
    requestAnimationFrame(() => { syncNavPill(); tidyHints(pane); });
  }
  refreshAll();
  watchHints(pane);
  try { new ResizeObserver(() => requestAnimationFrame(syncNavPill)).observe(nav); } catch { /* ignore */ }
  nav.addEventListener('scroll', () => syncNavPill(), { passive: true });
  sidebar.addEventListener('scroll', () => syncNavPill(), { passive: true });
  const dlgEl = container.closest('dialog.settings');
  if (dlgEl) {
    try {
      new MutationObserver(() => requestAnimationFrame(syncNavPill)).observe(dlgEl, {
        attributes: true,
        attributeFilter: ['open', 'class'],
      });
    } catch { /* ignore */ }
  }
  return { refresh: refreshAll, select: selectSection };
}

/* ---------- long hints become an ⓘ button ----------
   A hint that would wrap to 3 lines or more is tucked behind a small ⓘ next to the title, and
   shows in a popup on hover or keyboard focus. Shorter hints stay as they are. The tucked hint
   stays laid out (invisible, out of the flow) so it can be measured again when the panel resizes. */
const INFO = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 7.2v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="4.9" r=".95" fill="currentColor"/></svg>';
let tip = null, tipFor = null;
function showTip(btn) {
  const hint = btn.closest('.s-label')?.querySelector(':scope > .s-hint');
  if (!hint?.textContent) return;
  // The popup lives in the browser's top layer (a popover), so it shows over everything and is
  // never cut off by the panel it belongs to. Older browsers: inside the panel, as before.
  const top = typeof HTMLElement.prototype.showPopover === 'function';
  const host = top ? document.body : (btn.closest('dialog, .w-menu') || document.body);
  if (!tip) {
    tip = document.createElement('div'); tip.className = 's-tip'; tip.setAttribute('role', 'tooltip'); tip.id = 's-tip';
    if (top) tip.popover = 'manual';
  }
  if (tip.parentNode !== host) host.append(tip);
  if (top && !tip.matches(':popover-open')) tip.showPopover();
  tip.textContent = hint.textContent;
  tipFor = btn;
  btn.setAttribute('aria-describedby', 's-tip');
  tip.classList.remove('show');
  tip.style.left = tip.style.top = '0px';
  tip.style.transform = 'none';
  // Placed at 0,0 first: where it lands is the origin it's measured from (a parent with a
  // transform or backdrop blur moves that origin off the screen's corner).
  const b = btn.getBoundingClientRect(), t = tip.getBoundingClientRect();
  const o = { left: t.left, top: t.top };
  let x = b.left + b.width / 2 - t.width / 2, y = b.top - t.height - 8;
  if (y < 8) y = b.bottom + 8;
  x = Math.max(8, Math.min(x, innerWidth - t.width - 8));
  tip.style.left = (x - o.left) + 'px'; tip.style.top = (y - o.top) + 'px';
  tip.style.transform = '';
  requestAnimationFrame(() => tip.classList.add('show'));
}
function hideTip(btn) {
  if (tipFor !== btn || !tip) return;
  tip.classList.remove('show'); tipFor = null;
  // out of the top layer once it has faded (unless it was shown again meanwhile)
  setTimeout(() => { if (!tipFor && tip.matches?.(':popover-open')) tip.hidePopover(); }, 200);
}

export function tidyHints(root) {
  for (const hint of root.querySelectorAll('.s-label > .s-hint')) {
    const label = hint.parentElement, title = label.querySelector(':scope > .s-title');
    if (!title || hint.hidden || !hint.offsetParent) continue;
    const lh = parseFloat(getComputedStyle(hint).lineHeight) || 16;
    const long = hint.textContent.trim() && Math.round(hint.offsetHeight / lh) >= 3;
    label.classList.toggle('s-tipped', !!long);
    let btn = title.querySelector('.s-info');
    if (long && !btn) {
      btn = document.createElement('button');
      btn.type = 'button'; btn.className = 's-info'; btn.innerHTML = INFO;
      btn.setAttribute('aria-label', 'More about this setting');
      btn.addEventListener('mouseenter', () => showTip(btn));
      btn.addEventListener('focus', () => showTip(btn));
      btn.addEventListener('mouseleave', () => hideTip(btn));
      btn.addEventListener('blur', () => hideTip(btn));
      btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); tipFor === btn ? hideTip(btn) : showTip(btn); });
      title.append(btn);
    }
    if (btn) btn.hidden = !long;
  }
}
/** Re-check the hints whenever the panel's size changes (sections opening, Advanced, window). */
export function watchHints(root) {
  let raf = 0;
  new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => tidyHints(root)); }).observe(root);
}
