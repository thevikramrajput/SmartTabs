// BetterTab's background service worker.
//
// Gmail accounts (js/google-widget.js) asks Gmail's inbox feed which email is signed in at
// /u/0, /u/1, … until a number isn't signed in. For that last number Gmail answers with an
// old-style "sign in required" (HTTP Basic auth), and when a page makes the request the browser
// pops up a Username / Password box over the new tab. Requests made here, in the background,
// never show that box: the answer just comes back as "not signed in".

// Second safeguard: take the "sign in required" header off Gmail's feed replies to these requests,
// so there's nothing a browser could show a sign-in box for. Re-added each time this worker starts
// (session rules last until the browser closes). If a browser refuses it, nothing else changes.
const NO_SIGNIN_BOX = {
  id: 1,
  priority: 1,
  action: { type: 'modifyHeaders', responseHeaders: [{ header: 'www-authenticate', operation: 'remove' }] },
  condition: { urlFilter: '|https://mail.google.com/mail/u/*/feed/atom', resourceTypes: ['xmlhttprequest', 'other'] },
};
try {
  chrome.declarativeNetRequest?.updateSessionRules({ removeRuleIds: [1], addRules: [NO_SIGNIN_BOX] }).catch(() => {});
} catch { /* not supported: the background request alone already avoids the box */ }

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

async function readGmailSlot(u) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    // Don't follow a redirect to Google's sign-in page; a signed-in inbox answers on its own.
    const r = await fetch(`https://mail.google.com/mail/u/${u}/feed/atom`, { credentials: 'include', redirect: 'manual', cache: 'no-store', signal: ctrl.signal });
    if (r.type === 'opaqueredirect' || !r.ok) return null;
    const xml = await r.text();
    // <title>Gmail - Inbox for name@gmail.com</title>
    const email = ((xml.match(/<title>([^<]*)<\/title>/) || [])[1]?.match(EMAIL) || xml.match(EMAIL) || [])[0];
    return email ? { index: u, email } : null;
  } catch {
    return { error: true }; // offline, or took too long: not the same as "nobody signed in here"
  } finally {
    clearTimeout(t);
  }
}

// Configure extension action click to open the native SmartTabs AI Side Panel (Phase 4.5B).
try {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
} catch { /* unsupported in older browsers */ }

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // Only SmartTabs' own extension pages may invoke these handlers (never content scripts).
  if (sender.id !== chrome.runtime.id || sender.tab?.url?.startsWith('http')) return false;

  if (msg?.type === 'open-sidepanel') {
    const winId = sender.tab?.windowId;
    if (typeof msg.prompt === 'string' && msg.prompt.trim() && chrome.storage?.session?.set) {
      chrome.storage.session.set({
        'ai:pendingPrompt': { prompt: msg.prompt.trim().slice(0, 8000), autoSend: Boolean(msg.autoSend), ts: Date.now() },
      }).catch(() => {});
    }
    if (typeof winId === 'number' && chrome.sidePanel?.open) {
      chrome.sidePanel.open({ windowId: winId }).then(() => reply({ ok: true })).catch(() => reply({ ok: false }));
      return true;
    }
    reply({ ok: false });
    return false;
  }

  if (msg?.type !== 'gmail-slot') return false;
  readGmailSlot(Number(msg.u) | 0).then(reply);
  return true; // reply comes later
});
