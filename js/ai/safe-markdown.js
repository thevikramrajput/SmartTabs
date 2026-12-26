// Zero-dependency safe Markdown-to-DOM renderer (Phase 4.5E).
// Security invariants:
// - Uses strictly document.createElement + textContent (ZERO innerHTML / outerHTML / insertAdjacentHTML).
// - All raw HTML tags (including <script>, <img onerror=...>) render as inert text nodes.
// - Links allow ONLY https:// URLs with rel="noopener noreferrer" target="_blank".
// - Fenced code blocks include an accessible Copy button.

export function isSafeMarkdownLink(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const s = rawUrl.trim();
  if (!s.startsWith('https://')) return false;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Append inline Markdown spans (links, inline code, bold, italic) safely to parent.
 */
function appendInline(parent, text, doc = document) {
  const src = String(text || '');
  // Matches: [label](url), `code`, **bold**, *italic*
  const re = /\[([^\]\n]+)\]\(([^)\s]+)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) {
      parent.append(doc.createTextNode(src.slice(last, m.index)));
    }
    if (m[1] !== undefined && m[2] !== undefined) {
      const label = m[1];
      const href = m[2];
      if (isSafeMarkdownLink(href)) {
        const a = doc.createElement('a');
        a.className = 'sp-md-link';
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = label;
        parent.append(a);
      } else {
        // Unsafe scheme (e.g. javascript:, data:, http:) stays strictly inert text
        parent.append(doc.createTextNode(label));
      }
    } else if (m[3] !== undefined) {
      const code = doc.createElement('code');
      code.className = 'sp-inline-code';
      code.textContent = m[3];
      parent.append(code);
    } else if (m[4] !== undefined) {
      const strong = doc.createElement('strong');
      strong.textContent = m[4];
      parent.append(strong);
    } else if (m[5] !== undefined) {
      const em = doc.createElement('em');
      em.textContent = m[5];
      parent.append(em);
    }
    last = re.lastIndex;
  }
  if (last < src.length) {
    parent.append(doc.createTextNode(src.slice(last)));
  }
}

function appendTextBlock(target, chunk, doc = document) {
  const lines = String(chunk || '').split(/\r?\n/);
  let currentList = null;
  let currentListTag = '';

  const flushList = () => {
    if (currentList) {
      target.append(currentList);
      currentList = null;
      currentListTag = '';
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      flushList();
      const level = Math.min(4, Math.max(2, hMatch[1].length + 1)); // h2..h4 inside side panel
      const h = doc.createElement(`h${level}`);
      h.className = 'sp-md-h';
      appendInline(h, hMatch[2], doc);
      target.append(h);
      continue;
    }

    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (currentListTag !== 'ul') {
        flushList();
        currentList = doc.createElement('ul');
        currentList.className = 'sp-md-list';
        currentListTag = 'ul';
      }
      const li = doc.createElement('li');
      appendInline(li, ulMatch[1], doc);
      currentList.append(li);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (currentListTag !== 'ol') {
        flushList();
        currentList = doc.createElement('ol');
        currentList.className = 'sp-md-list';
        currentListTag = 'ol';
      }
      const li = doc.createElement('li');
      appendInline(li, olMatch[1], doc);
      currentList.append(li);
      continue;
    }

    flushList();
    const p = doc.createElement('p');
    appendInline(p, rawLine, doc);
    target.append(p);
  }
  flushList();
}

/**
 * Render Markdown safely into `target` using pure DOM creation and textContent.
 */
export function renderSafeMarkdown(target, markdown, { doc = document, onCopyCode = null } = {}) {
  target.replaceChildren();
  const src = String(markdown || '');
  const fenceRe = /```([a-z0-9_+-]*)\r?\n([\s\S]*?)```/gi;
  let last = 0;
  let m;
  while ((m = fenceRe.exec(src))) {
    if (m.index > last) appendTextBlock(target, src.slice(last, m.index), doc);

    const wrap = doc.createElement('div');
    wrap.className = 'sp-code';
    const head = doc.createElement('div');
    head.className = 'sp-code-head';
    const lang = doc.createElement('span');
    lang.textContent = m[1] || 'code';
    const copy = doc.createElement('button');
    copy.type = 'button';
    copy.className = 'sp-btn';
    copy.textContent = 'Copy';
    const codeText = m[2];
    copy.addEventListener('click', async () => {
      try {
        if (onCopyCode) await onCopyCode(codeText);
        else await globalThis.navigator?.clipboard?.writeText?.(codeText);
        copy.textContent = 'Copied';
        setTimeout(() => { copy.textContent = 'Copy'; }, 1200);
      } catch { /* ignore */ }
    });
    head.append(lang, copy);
    const pre = doc.createElement('pre');
    const code = doc.createElement('code');
    code.textContent = codeText;
    pre.append(code);
    wrap.append(head, pre);
    target.append(wrap);
    last = fenceRe.lastIndex;
  }
  if (last < src.length) appendTextBlock(target, src.slice(last), doc);
}
