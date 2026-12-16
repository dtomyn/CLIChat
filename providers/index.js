// Provider registry. Every *.js file in this folder (except this one) that exports
// the provider interface is picked up automatically — drop in a new file to add an engine.

const fs = require('fs');
const path = require('path');

const providers = {};
for (const file of fs.readdirSync(__dirname)) {
  if (!file.endsWith('.js') || file === 'index.js') continue;
  const p = require(path.join(__dirname, file));
  if (p && p.id && typeof p.run === 'function') providers[p.id] = p;
}

// Demo filming support (see recorder.js). Off unless one of these is set.
if (process.env.LUMEN_RECORD || process.env.LUMEN_REPLAY) {
  const rec = require('./recorder');
  for (const p of Object.values(providers)) {
    if (process.env.LUMEN_REPLAY) rec.replay(p, path.resolve(process.env.LUMEN_REPLAY));
    else rec.record(p, path.resolve(process.env.LUMEN_RECORD));
  }
}

let cache = null;
let cacheAt = 0;
let inflight = null; // the check in progress, shared by everyone who asks while it runs
const REFRESH_AFTER_MS = 60_000;

function check() {
  if (!inflight) {
    inflight = Promise.all(Object.values(providers).map(async (p) => {
      const d = await p.detect().catch((e) => ({ available: false, message: e.message }));
      return { id: p.id, name: p.name, vendor: p.vendor, description: p.description, models: p.models, supportsResume: p.supportsResume, agentOnly: !!p.agentOnly, ...d };
    })).then((entries) => { cache = entries; cacheAt = Date.now(); return entries; }).finally(() => { inflight = null; });
  }
  return inflight;
}

/** The last engine list however old it is, or null if none has been found yet. Never starts a check. */
const cached = () => cache;

/** The engine list. A list older than a minute is still returned at once and refreshed behind; `force` waits for a new check. */
async function status(force = false) {
  if (!force && cache) {
    if (Date.now() - cacheAt >= REFRESH_AFTER_MS) check().catch(() => {});
    return cache;
  }
  return check();
}

module.exports = { providers, status, cached, get: (id) => providers[id] };
