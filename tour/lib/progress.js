// Which tour chapters the evaluator has finished, kept in the browser's localStorage. Every call tolerates a missing or
// refusing storage (private windows, blocked cookies): the tour still runs, progress just isn't kept.

const KEY = 'lumen-tour-progress';

function defaultStorage() {
  try { return globalThis.localStorage; } catch { return undefined; }
}

/** The ids of finished chapters ("02-chat-and-stream", ...). Empty when nothing is stored or storage can't be read. */
export function loadProgress(storage = defaultStorage()) {
  try {
    const list = JSON.parse(storage.getItem(KEY) || '[]');
    return new Set(Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Records a chapter as finished. Does nothing if storage can't be written. */
export function markDone(id, storage = defaultStorage()) {
  try {
    const done = loadProgress(storage);
    done.add(String(id));
    storage.setItem(KEY, JSON.stringify([...done]));
  } catch { /* progress just isn't kept */ }
}

/** Forgets every finished chapter. Does nothing if storage can't be written. */
export function resetProgress(storage = defaultStorage()) {
  try { storage.removeItem(KEY); } catch { /* nothing to reset */ }
}
