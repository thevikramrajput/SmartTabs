// Developer Project Tracker widget (local-first, stored inside w.data.projects).
// Zero external accounts required; survives reloads and backup export/import automatically.
import { uiConfirm } from './ui-dialog.js';
import {
  PROJECT_STATUSES, normalizeProject, filterProjects, statusLabelOf,
} from './dev-helpers.js';

const I_PROJ = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M8.5 13.5l2 2 4.5-4.5"/></svg>';
const I_PLUS = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M12 5v14M5 12h14"/></svg>';
const I_EDIT = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M15.5 4.5l4 4L9 19l-5 1 1-5 10.5-10.5z"/></svg>';
const I_DEL = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg>';

const uid = () => 'prj_' + Math.random().toString(36).slice(2, 10);

export const projectWidgets = {
  projects: {
    name: 'Projects',
    description: 'Track your software projects locally with status, stack, links and optional progress.',
    icon: I_PROJ,
    hideName: true,
    theme: {},
    size: '4x2',
    sizes: ['2x4', '4x2', '4x4'],
    create: () => ({ projects: [], statusFilter: 'all' }),
    mount(body, w, api) {
      const d = w.data;
      d.projects = (Array.isArray(d.projects) ? d.projects : []).map((p) => normalizeProject(p)).filter(Boolean);
      let query = '';
      let editingId = null; // null | 'new' | project.id
      let formError = '';

      body.innerHTML = `
        <div class="prj">
          <div class="prj-head">
            <span class="prj-ico">${I_PROJ}</span>
            <b class="prj-title">Projects</b>
            <span class="prj-count"></span>
            <button type="button" class="prj-add-btn" aria-label="Add project" title="Add project">${I_PLUS}</button>
          </div>
          <div class="prj-tools">
            <input type="search" class="prj-search" placeholder="Filter projects…" aria-label="Filter projects" autocomplete="off" spellcheck="false">
            <select class="prj-status-sel" aria-label="Filter by status">
              <option value="all">All</option>
              ${PROJECT_STATUSES.map((s) => `<option value="${s.id}">${s.label}</option>`).join('')}
            </select>
          </div>
          <div class="prj-form-wrap" hidden></div>
          <ul class="prj-list"></ul>
          <div class="prj-empty" hidden></div>
        </div>`;

      const $ = (s) => body.querySelector(s);
      const countEl = $('.prj-count');
      const searchIn = $('.prj-search');
      const statusSel = $('.prj-status-sel');
      const formWrap = $('.prj-form-wrap');
      const listEl = $('.prj-list');
      const emptyEl = $('.prj-empty');

      statusSel.value = d.statusFilter || 'all';
      searchIn.addEventListener('input', () => { query = searchIn.value; draw(); });
      statusSel.addEventListener('change', () => { d.statusFilter = statusSel.value; api.save(); draw(); });
      $('.prj-add-btn').addEventListener('click', () => {
        editingId = editingId === 'new' ? null : 'new';
        formError = '';
        draw();
      });

      function openForm(existing = null) {
        formWrap.hidden = false;
        listEl.hidden = true;
        emptyEl.hidden = true;
        const p = existing || { name: '', desc: '', status: 'planning', stack: [], repoUrl: '', liveUrl: '', startDate: '', deadline: '', progress: '', notes: '' };
        formWrap.innerHTML = `
          <form class="prj-form" autocomplete="off">
            <input type="text" name="name" maxlength="60" placeholder="Project name *" aria-label="Project name" required>
            <input type="text" name="desc" maxlength="200" placeholder="Short description" aria-label="Description">
            <div class="prj-row">
              <select name="status" aria-label="Status">
                ${PROJECT_STATUSES.map((s) => `<option value="${s.id}">${s.label}</option>`).join('')}
              </select>
              <input type="number" name="progress" min="0" max="100" placeholder="Progress % (optional)" aria-label="Progress percentage">
            </div>
            <input type="text" name="stack" maxlength="200" placeholder="Stack tags (comma-separated, e.g. React, Node)" aria-label="Technology stack">
            <div class="prj-row">
              <input type="url" name="repoUrl" placeholder="Repo URL (https://…)" aria-label="Repository URL">
              <input type="url" name="liveUrl" placeholder="Live URL (https://…)" aria-label="Live deployment URL">
            </div>
            <div class="prj-row">
              <input type="date" name="startDate" aria-label="Start date" title="Start date">
              <input type="date" name="deadline" aria-label="Target deadline" title="Target deadline">
            </div>
            <textarea name="notes" rows="2" maxlength="500" placeholder="Notes (optional)" aria-label="Project notes"></textarea>
            <p class="prj-err" hidden></p>
            <div class="prj-form-acts">
              <button type="button" class="prj-cancel">Cancel</button>
              <button type="submit" class="prj-save">${existing ? 'Save' : 'Add project'}</button>
            </div>
          </form>`;
        const form = formWrap.querySelector('form');
        form.elements.name.value = p.name || '';
        form.elements.desc.value = p.desc || '';
        form.elements.status.value = p.status || 'planning';
        form.elements.progress.value = p.progress ?? '';
        form.elements.stack.value = (p.stack || []).join(', ');
        form.elements.repoUrl.value = p.repoUrl || '';
        form.elements.liveUrl.value = p.liveUrl || '';
        form.elements.startDate.value = p.startDate || '';
        form.elements.deadline.value = p.deadline || '';
        form.elements.notes.value = p.notes || '';

        const errEl = formWrap.querySelector('.prj-err');
        if (formError) { errEl.textContent = formError; errEl.hidden = false; }

        form.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Escape') { editingId = null; formError = ''; draw(); }
        });
        formWrap.querySelector('.prj-cancel').addEventListener('click', () => { editingId = null; formError = ''; draw(); });
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const rawRepo = form.elements.repoUrl.value.trim();
          const rawLive = form.elements.liveUrl.value.trim();
          const next = normalizeProject({
            id: existing?.id || uid(),
            name: form.elements.name.value,
            desc: form.elements.desc.value,
            status: form.elements.status.value,
            progress: form.elements.progress.value,
            stack: form.elements.stack.value,
            repoUrl: rawRepo,
            liveUrl: rawLive,
            startDate: form.elements.startDate.value,
            deadline: form.elements.deadline.value,
            notes: form.elements.notes.value,
            updatedAt: Date.now(),
          });
          if (!next) {
            errEl.textContent = 'Enter a project name.';
            errEl.hidden = false;
            return;
          }
          if ((rawRepo && !next.repoUrl) || (rawLive && !next.liveUrl)) {
            errEl.textContent = 'URLs must start with http:// or https://';
            errEl.hidden = false;
            return;
          }
          if (existing) {
            const idx = d.projects.indexOf(existing);
            if (idx >= 0) d.projects[idx] = next;
          } else {
            d.projects.unshift(next);
          }
          editingId = null;
          formError = '';
          api.save();
          draw();
        });
        setTimeout(() => form.elements.name.focus(), 20);
      }

      function draw() {
        countEl.textContent = d.projects.length ? String(d.projects.length) : '';
        api.setCount(d.projects.length ? `${d.projects.length}` : '');
        if (editingId) {
          const target = editingId === 'new' ? null : d.projects.find((p) => p.id === editingId) || null;
          $('.prj-tools').hidden = true;
          openForm(target);
          return;
        }
        $('.prj-tools').hidden = !d.projects.length;
        formWrap.hidden = true;
        formWrap.innerHTML = '';

        const shown = filterProjects(d.projects, query, d.statusFilter || 'all');
        if (!shown.length) {
          listEl.hidden = true;
          emptyEl.hidden = false;
          emptyEl.innerHTML = '';
          const msg = document.createElement('p');
          msg.textContent = d.projects.length ? 'No matching projects.' : 'Track your repos, stacks & launches here.';
          emptyEl.append(msg);
          if (!d.projects.length) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'prj-empty-cta';
            btn.textContent = 'Add your first project';
            btn.addEventListener('click', () => { editingId = 'new'; draw(); });
            emptyEl.append(btn);
          }
          return;
        }

        emptyEl.hidden = true;
        listEl.hidden = false;
        listEl.replaceChildren(...shown.map((p) => {
          const li = document.createElement('li');
          li.className = `prj-card st-${p.status}`;

          const top = document.createElement('div');
          top.className = 'prj-card-top';
          const name = document.createElement('b');
          name.className = 'prj-name';
          name.textContent = p.name;
          const badge = document.createElement('span');
          badge.className = `prj-badge st-${p.status}`;
          badge.textContent = statusLabelOf(p.status);
          const acts = document.createElement('div');
          acts.className = 'prj-card-acts';
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'prj-ico-btn';
          editBtn.setAttribute('aria-label', `Edit ${p.name}`);
          editBtn.title = 'Edit';
          editBtn.innerHTML = I_EDIT;
          editBtn.addEventListener('click', () => { editingId = p.id; draw(); });
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'prj-ico-btn danger';
          delBtn.setAttribute('aria-label', `Delete ${p.name}`);
          delBtn.title = 'Delete';
          delBtn.innerHTML = I_DEL;
          delBtn.addEventListener('click', async () => {
            if (!(await uiConfirm({ title: 'Delete project?', message: `“${p.name}” will be removed from this widget.`, confirmLabel: 'Delete', danger: true }))) return;
            d.projects = d.projects.filter((x) => x.id !== p.id);
            api.save();
            draw();
          });
          acts.append(editBtn, delBtn);
          top.append(name, badge, acts);
          li.append(top);

          if (p.desc) {
            const desc = document.createElement('p');
            desc.className = 'prj-desc';
            desc.textContent = p.desc;
            li.append(desc);
          }

          if (p.progress !== null && p.progress !== undefined) {
            const bar = document.createElement('div');
            bar.className = 'prj-prog';
            bar.setAttribute('role', 'progressbar');
            bar.setAttribute('aria-valuenow', String(p.progress));
            bar.setAttribute('aria-valuemin', '0');
            bar.setAttribute('aria-valuemax', '100');
            bar.title = `${p.progress}% complete`;
            const fill = document.createElement('span');
            fill.style.width = `${p.progress}%`;
            bar.append(fill);
            li.append(bar);
          }

          const foot = document.createElement('div');
          foot.className = 'prj-foot';
          if (p.stack?.length) {
            const tags = document.createElement('div');
            tags.className = 'prj-tags';
            for (const t of p.stack.slice(0, 4)) {
              const s = document.createElement('span');
              s.className = 'prj-tag';
              s.textContent = t;
              tags.append(s);
            }
            foot.append(tags);
          }
          const links = document.createElement('div');
          links.className = 'prj-links';
          if (p.repoUrl) {
            const a = document.createElement('a');
            a.href = p.repoUrl;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = 'Repo';
            links.append(a);
          }
          if (p.liveUrl) {
            const a = document.createElement('a');
            a.href = p.liveUrl;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = 'Live';
            links.append(a);
          }
          if (links.childElementCount) foot.append(links);
          if (p.deadline) {
            const dl = document.createElement('span');
            dl.className = 'prj-due';
            dl.textContent = `Due ${p.deadline}`;
            foot.append(dl);
          }
          if (foot.childElementCount) li.append(foot);

          return li;
        }));
      }

      draw();
    },
    settings: (w) => [
      {
        label: 'Filter', choice: [['all', 'All'], ['in_progress', 'Active'], ['completed', 'Done']],
        get: () => (['all', 'in_progress', 'completed'].includes(w.data.statusFilter) ? w.data.statusFilter : 'all'),
        set: (v) => { w.data.statusFilter = v; },
      },
      {
        actions: [
          {
            label: 'Clear completed',
            disabled: () => !(w.data.projects || []).some((p) => p.status === 'completed'),
            run: () => { w.data.projects = w.data.projects.filter((p) => p.status !== 'completed'); },
          },
        ],
      },
    ],
  },
};
