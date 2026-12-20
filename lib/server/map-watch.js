// Lumen server: Keeps the program maps of the folders in use up to date (plan 29, D2). Polling, not fs.watch (which
// misses and repeats events on OneDrive and network folders): every ten minutes each watched folder is built again, which
// reads only the files that changed. A reply that changed files refreshes its folder at once. Folders are built one at a
// time, through the same guard as the map page, so a page request and a tick on one folder never run together.
// Folders shown on the Program map page (which can map any folder, not only the notebook) are remembered while Lumen runs
// and checked too, for 7 days after they were last shown; a restart forgets them until the page shows them again.
// Folders are looked at with the time-limited check (workspace.js foundFolders): a network share that is not connected
// answers "not found" after a few seconds instead of holding the server up. A whole drive or share is never built.
const path = require('path');
const { rebuild, keyOf } = require('./map-build');
const { foundFolders, isDriveRoot } = require('./workspace');

const RECENT_MS = 7 * 86400000;
const MAX_FOLDERS = 10;

/**
 * Starts the watcher. `build(ws)` is what builds a folder (the shared guarded refresh; tests pass a stub).
 * @returns {{ tick(): Promise<void>, refresh(workspace: string): Promise<void>, viewed(workspace: string): void, stop(): void }}
 */
function start({ store, interval = 600000, now = Date.now, build = rebuild } = {}) {
  let queue = Promise.resolve();
  // Runs `fn` after everything queued before it; never rejects.
  const serial = (fn) => { const next = queue.then(fn).catch(() => {}); queue = next; return next; };
  // Folders the Program map page showed, by folder: when it last showed each (in memory only).
  const shown = new Map();

  // The saved notebook folder, then the folders shown on the map page, then the folders of chats used in the last 7 days
  // (each newest first), up to 10 that exist.
  async function folders() {
    const candidates = [], seen = new Set();
    const add = (f) => {
      if (typeof f !== 'string' || !f || !path.isAbsolute(f) || isDriveRoot(f)) return;
      const k = keyOf(f);
      if (seen.has(k)) return;
      seen.add(k); candidates.push(f);
    };
    try { add(store.settings.get().workspace); } catch {}
    const cutoff = now() - RECENT_MS;
    for (const [k, v] of shown) if (!(v.at >= cutoff)) shown.delete(k);
    for (const v of [...shown.values()].sort((a, b) => b.at - a.at)) add(v.folder);
    try {
      for (const c of store.conversations.list()) {
        if (!(c.updatedAt >= cutoff)) continue;
        let ws = c.workspace;
        if (!ws && store.conversations.get) { try { ws = (store.conversations.get(c.id) || {}).workspace; } catch {} }
        add(ws);
      }
    } catch {}
    const found = await foundFolders(candidates);
    return candidates.filter(found).slice(0, MAX_FOLDERS);
  }

  // A tick while the previous one is still running (a slow folder) is skipped: it gets the running tick's promise.
  let ticking = null;
  const watcher = {
    tick: () => ticking || (ticking = serial(async () => {
      for (const ws of await folders()) { try { await build(ws); } catch { /* a folder that can't be built is tried again next time */ } }
    }).finally(() => { ticking = null; })),
    viewed(workspace) {
      if (typeof workspace !== 'string' || !workspace || !path.isAbsolute(workspace) || isDriveRoot(workspace)) return;
      const k = keyOf(workspace);
      shown.delete(k); shown.set(k, { folder: workspace, at: now() });
      while (shown.size > MAX_FOLDERS) shown.delete(shown.keys().next().value);
    },
    refresh: (workspace) => (typeof workspace === 'string' && workspace ? serial(async () => { await build(workspace); }) : Promise.resolve()),
    stop() { clearInterval(timer); },
  };
  const timer = setInterval(() => { watcher.tick(); }, interval);
  timer.unref();
  return watcher;
}

module.exports = { start, RECENT_MS, MAX_FOLDERS };
