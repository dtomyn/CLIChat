// Lumen front-end: DOM, formatting and API helpers, plus toasts.
import { icon } from './icons.js';
import { S } from './state.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (url, opts = {}) => {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body && typeof opts.body !== 'string' && !(opts.body instanceof Blob) ? JSON.stringify(opts.body) : opts.body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, data });
  return data;
};
const baseName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || p;
const extOf = (p) => (baseName(p).match(/\.([a-z0-9]+)$/i) || [, 'file'])[1].slice(0, 4);
const fmtSize = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
const timeAgo = (t) => { const s = (Date.now() - t) / 1000; if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`; return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
// Shown above a file list when the server stopped listing a very large folder (GET /api/folder/files?all=1 → truncated).
const truncatedNote = (list) => (list?.truncated ? '<p class="pipeline-help">This folder has a lot of files, so only the first 5,000 are listed.</p>' : '');
// Whether a text box, list or choice inside `root` has the focus (a dialog's delayed first focus leaves it there).
const fieldHasFocus = (root) => { const a = document.activeElement; return !!(a && root?.contains(a) && a.matches('input, textarea, select, [contenteditable="true"]')); };
const firstName = () => (S.settings.userName || '').split(' ')[0];

// The biggest file Lumen accepts as an upload, in whole MB (the server's limit, from GET /api/status; unknown until that answers).
const uploadLimitMB = () => (S.limits?.uploadBytes ? Math.round(S.limits.uploadBytes / 1048576) : 0);
// Why a file can't be uploaded, or '' when it can (a file already in the project folder is attached in place and has no limit).
const tooLargeMessage = (file) => S.limits?.uploadBytes && file.size > S.limits.uploadBytes
  ? `${file.name} is ${Math.ceil(file.size / 1048576)} MB. Files you upload can be up to ${uploadLimitMB()} MB. Put it in your project folder and attach it from there instead.` : '';

// `ms`: how long it stays (longer text needs longer); a new line in `text` starts a new line in the toast.
// `action: { label, run }` adds a button (such as Undo); a toast with a button stays 8 seconds unless `ms` says otherwise.
function toast(text, ic = 'check', { ms, action } = {}) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `${icon(ic)}<span>${esc(text)}</span>${action ? `<button class="toast-action" type="button">${esc(action.label)}</button>` : ''}`;
  $('#toasts').appendChild(el);
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 260); };
  if (action) el.querySelector('.toast-action').addEventListener('click', () => { close(); action.run(); }, { once: true });
  setTimeout(close, ms ?? (action ? 8000 : 2800));
}

export { $, $$, api, baseName, esc, extOf, fieldHasFocus, firstName, fmtSize, timeAgo, toast, tooLargeMessage, truncatedNote };
