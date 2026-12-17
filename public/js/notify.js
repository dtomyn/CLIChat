// Lumen front-end: Knowing when a reply is ready (intent 83): the unread count in the tab's title, the desktop
// notification (Settings › Tell me when a reply is ready, off unless turned on) and watching replies this page isn't
// following until they end. Driven by refreshConvs (sidebar.js).
import { api } from './utils.js';
import { S } from './state.js';
import { go } from './router.js';
import { refreshConvs } from './sidebar.js';

const BASE_TITLE = 'Lumen';
let seen = null; // ids of the chats that were unread at the last look; null before the first look (nothing is announced then)
let watchTimer = null;

// Called with every fresh chat list: the title, a notification for each chat that has just become unread, and a look
// again shortly while a chat is replying that this page isn't following (it may finish unseen and become unread).
function noteConvs(convs = S.convs) {
  const unread = convs.filter((c) => c.unread);
  document.title = unread.length ? `(${unread.length}) ${BASE_TITLE}` : BASE_TITLE;
  if (seen) for (const c of unread) if (!seen.has(c.id) && c.id !== openChatId()) announce(c.id, c.title, !!c.attention);
  seen = new Set(unread.map((c) => c.id));
  clearTimeout(watchTimer); watchTimer = null;
  if (convs.some((c) => c.running && !S.live.has(c.id))) watchAgain(WATCH_MS);
}

// Asks for the chat list again after `ms` (a fresh list calls noteConvs, which decides on the next look). If the server
// doesn't answer, it tries again later and later, up to once a minute.
const WATCH_MS = 3000;
function watchAgain(ms) {
  clearTimeout(watchTimer);
  watchTimer = setTimeout(() => { refreshConvs().catch(() => watchAgain(Math.min(ms * 2, 60000))); }, ms);
}

const openChatId = () => (S.view === 'chat' && !document.hidden ? S.current?.id : null);

// A reply this page followed has ended. The chat being looked at stays read (a notification still comes when the tab is
// hidden); any other chat becomes unread, like a reply that finished with no page watching. Each tab following the reply
// decides for itself, so a tab where the chat isn't open marks it unread even when another tab shows it.
async function replyFinished(conv, msg) {
  if (!conv?.id) return;
  const attention = !!(msg.error || (msg.approvals || []).length);
  if (S.view === 'chat' && S.current === conv) { if (document.hidden) announce(conv.id, conv.title, attention); return; }
  try { await api(`/api/conversations/${conv.id}`, { method: 'PATCH', body: { unread: true } }); await refreshConvs(); } catch { /* the dot is a nicety */ }
}

// A desktop notification, only when the switch is on, the browser allows it and the Lumen tab is not in front. It names
// the chat, never the reply's text. Clicking it brings the tab forward and opens the chat.
function announce(id, title, attention) {
  if (!S.settings.notifyWhenReady || !document.hidden || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(attention ? 'A reply needs your attention' : 'Reply ready', { body: title || 'Lumen', tag: `lumen-${id}` });
    n.onclick = () => { window.focus(); go(`c/${id}`); n.close(); };
  } catch { /* the browser refused: the dot and the title still show it */ }
}

// Turning the switch on asks the browser once (it must follow a click). Returns whether notifications can be shown.
async function askToNotify() {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* treated as no */ } }
  return Notification.permission === 'granted';
}

export { askToNotify, noteConvs, replyFinished };
