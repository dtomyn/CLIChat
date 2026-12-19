// Lumen server: Keeps the program maps of the folders in use up to date (plan 29, D2). Polling, not fs.watch (which
// misses and repeats events on OneDrive and network folders): every ten minutes each watched folder is built again, which
// reads only the files that changed. A reply that changed files refreshes its folder at once. Folders are built one at a
// time, through the same guard as the map page, so a page request and a tick on one folder never run together.
const fs = require('fs');
const path = require('path');
const { rebuild, keyOf } = require('./map-build');

const RECENT_MS = 7 * 86400000;
const MAX_FOLDERS = 10;

/**
 * Starts the watcher. `build(ws)` is what builds a folder (the shared guarded refresh; tests pass a stub).
 * @returns {{ tick(): Promise<void>, refresh(workspace: string): Promise<void>, stop(): void }}
 */
function start({ store, interval = 600000, now = Date.now, build = rebuild } = {}) {
  let queue = Promise.resolve();
  // Runs `fn` after everything queued before it; never rejects.
  const serial = (fn) => { const next = queue.then(fn).catch(() => {}); queue = next; return next; };

  // The saved notebook folder, then the folders of chats used in the last 7 days (newest first), up to 10 that exist.
  function folders() {
    const out = [], seen = new Set();
    const add = (f) => {
      if (out.length >= MAX_FOLDERS || typeof f !== 'string' || !f || !path.isAbsolute(f)) return;
      const k = keyOf(f);
      if (seen.has(k)) return;
      try { if (!fs.statSync(f).isDirectory()) return; } catch { return; }
      seen.add(k); out.push(f);
    };
    try { add(store.settings.get().workspace); } catch {}
    try {
      const cutoff = now() - RECENT_MS;
      for (const c of store.conversations.list()) {
        if (!(c.updatedAt >= cutoff)) continue;
        let ws = c.workspace;
        if (!ws && store.conversations.get) { try { ws = (store.conversations.get(c.id) || {}).workspace; } catch {} }
        add(ws);
      }
    } catch {}
    return out;
  }

  const watcher = {
    tick: () => serial(async () => { for (const ws of folders()) { try { await build(ws); } catch { /* a folder that can't be built is tried again next time */ } } }),
    refresh: (workspace) => (typeof workspace === 'string' && workspace ? serial(async () => { await build(workspace); }) : Promise.resolve()),
    stop() { clearInterval(timer); },
  };
  const timer = setInterval(() => { watcher.tick(); }, interval);
  timer.unref();
  return watcher;
}

module.exports = { start, RECENT_MS, MAX_FOLDERS };
