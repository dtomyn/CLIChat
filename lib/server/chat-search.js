// Lumen server: search inside chats (intent 84). Finds chats by what was said: the text of every message and the names of
// the files a reply saved. The searchable text of each chat is kept in memory, keyed by the file's modified time, so a
// search reads only the chat files that changed since the last one.
const fs = require('fs');
const path = require('path');
const store = require('../store');

const LIMIT = 30, MAX_QUERY = 200, EXCERPT = 120;
const dir = () => path.join(store.DATA, 'conversations');
const cache = new Map(); // file name -> { mtimeMs, size, title, updatedAt, messages: [{ id, text, norm }] }

// Lower case with accents removed. `map[i]` is where character i of the result came from in `s`, so a match found in the
// normalised text can be cut out of the original (lower-casing or removing a mark can change the length).
function fold(s, withMap = false) {
  let out = ''; const map = [];
  for (let i = 0; i < s.length; i += 1) {
    const f = s[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    out += f;
    if (withMap) for (let k = 0; k < f.length; k += 1) map.push(i);
  }
  return withMap ? { norm: out, map } : out;
}
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const words = (q) => [...new Set(fold(String(q || '')).split(/\s+/).filter(Boolean))];

function messageText(m) {
  const files = Array.isArray(m.files) ? m.files.filter((f) => typeof f === 'string').map((f) => path.basename(f.replace(/\\/g, '/'))) : [];
  return [typeof m.content === 'string' ? m.content : '', ...files].filter(Boolean).join('\n');
}

function load(file, st) {
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit;
  let c;
  try { c = JSON.parse(fs.readFileSync(path.join(dir(), file), 'utf8')); } catch { return hit || null; } // unreadable just now: keep what we had
  if (!c || typeof c !== 'object') return null;
  const messages = (Array.isArray(c.messages) ? c.messages : []).filter((m) => m && typeof m === 'object').map((m) => {
    const text = messageText(m);
    return { id: m.id, text, norm: fold(text) };
  });
  const entry = { mtimeMs: st.mtimeMs, size: st.size, title: c.title || 'Untitled chat', updatedAt: c.updatedAt || 0, messages };
  cache.set(file, entry);
  return entry;
}

// About 120 characters around the first match, cut from the original text, escaped, with every matched word in <b>.
function excerptOf(text, ws) {
  const { norm, map } = fold(text, true);
  let first = -1;
  for (const w of ws) { const i = norm.indexOf(w); if (i >= 0 && (first < 0 || i < first)) first = i; }
  if (first < 0) return '';
  const from = Math.max(0, first - 40);
  const start = map[from] ?? 0, end = Math.min(text.length, start + EXCERPT);
  const plain = text.slice(start, end).replace(/\s/g, ' ');
  // Matched ranges, in the slice's own positions.
  const ranges = [];
  for (const w of ws) {
    for (let i = norm.indexOf(w); i >= 0; i = norm.indexOf(w, i + 1)) {
      const a = map[i], b = map[i + w.length - 1] + 1;
      if (a >= start && b <= end) ranges.push([a - start, b - start]);
      else if (a >= end) break;
    }
  }
  ranges.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const r of ranges) { const last = merged[merged.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push([...r]); }
  let html = '', at = 0;
  for (const [a, b] of merged) { html += escapeHtml(plain.slice(at, a)) + `<b>${escapeHtml(plain.slice(a, b))}</b>`; at = b; }
  html += escapeHtml(plain.slice(at));
  return `${start > 0 ? '…' : ''}${html.trim() ? html : ''}${end < text.length ? '…' : ''}`;
}

/** The chats with a message holding every word of `q`, newest first: { results, truncated }. */
function search(q, limit = 30) {
  const ws = words(String(q || '').slice(0, MAX_QUERY));
  const results = [];
  if (!ws.length) return { results, truncated: false };
  let files;
  try { files = fs.readdirSync(dir()).filter((f) => f.endsWith('.json')); } catch { return { results, truncated: false }; }
  const live = new Set(files);
  for (const f of cache.keys()) if (!live.has(f)) cache.delete(f);
  const found = [];
  for (const f of files) {
    let st; try { st = fs.statSync(path.join(dir(), f)); } catch { continue; }
    const c = load(f, st);
    if (!c) continue;
    const hits = [];
    c.messages.forEach((m, i) => { if (ws.every((w) => m.norm.includes(w))) hits.push(i); });
    if (hits.length) found.push({ id: f.slice(0, -5), c, hits });
  }
  found.sort((a, b) => b.c.updatedAt - a.c.updatedAt);
  for (const { id, c, hits } of found.slice(0, limit)) {
    const at = hits[hits.length - 1], m = c.messages[at]; // the newest message that matches
    results.push({ id, title: c.title, updatedAt: c.updatedAt, messageId: m.id || null, excerpt: excerptOf(m.text, ws), more: hits.length - 1, last: at === c.messages.length - 1 });
  }
  return { results, truncated: found.length > limit };
}

module.exports = { search, fold, words };
