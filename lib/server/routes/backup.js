// Lumen server: Back up and restore (intent 79). GET /api/backup downloads a backup of everything Lumen keeps;
// POST /api/backup/check reads a backup file (the zip as the body) and says what it holds, with a one-time id;
// POST /api/backup/restore { id, mode: 'add' | 'replace' } restores the checked file; POST /api/backup/folder shows the
// automatic backups folder. Every route is behind allowedRequest() in server.js like the rest of /api/.
const crypto = require('crypto');
const fs = require('fs');
const store = require('../../store');
const backup = require('../../backup');
const builtinUpdates = require('../../builtin-updates');
const retiredAgents = require('../../retired-agents');
const state = require('../state');
const { running } = require('../chat');
const { openPath } = require('../folders');
const { httpError, json, readBody, send } = require('../http-util');

const WAIT = 'Wait for replies to finish, then try again.';
const CHECK_KEEP_MS = 10 * 60000; // long enough to read the summary and choose; the file is then let go
// A backup is consistent only when nothing is being written: no reply running, no schedule starting, no other restore.
let restoring = false;
const busy = () => restoring || running.size > 0 || !!state.scheduleRunner?.busy?.();
// The one checked file waiting for Add or Replace (only the latest is kept; it holds up to 200 MB, so it is dropped
// after CHECK_KEEP_MS, or as soon as it is restored or refused).
let checked = null;
const expire = () => { if (checked && Date.now() - checked.at > CHECK_KEEP_MS) checked = null; };
setInterval(expire, 60000).unref();

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, m }) {
  if (resource !== 'backup') return;
  if (!rid && m === 'GET') {
    if (busy()) return send(res, 409, { error: WAIT });
    restoring = true;
    let buffer;
    try { buffer = await backup.build(); } finally { restoring = false; }
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${backup.fileName()}"`, 'Content-Length': buffer.length, 'Cache-Control': 'no-store' });
    return res.end(buffer);
  }
  if (rid === 'check' && m === 'POST') {
    // Only a zip body: another web page can't send this type without the browser asking Lumen first (never allowed).
    if (!/^application\/(zip|x-zip-compressed)\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) throw httpError(415, 'Choose a Lumen backup file (.zip).');
    const body = await readBody(req, backup.LIMITS.zip);
    if (busy()) return send(res, 409, { error: WAIT });
    const summary = await backup.inspect(body);
    checked = { id: crypto.randomUUID(), buffer: body, at: Date.now() };
    return send(res, 200, { ...summary, id: checked.id });
  }
  if (rid === 'restore' && m === 'POST') {
    const { id, mode } = await json(req);
    if (!['add', 'replace'].includes(mode)) return send(res, 400, { error: 'Choose Add to what\'s here or Replace what\'s here.' });
    if (busy()) return send(res, 409, { error: WAIT });
    if (!checked || checked.id !== id || Date.now() - checked.at > CHECK_KEEP_MS) { checked = null; return send(res, 400, { error: 'Choose the backup file again.' }); }
    const { buffer } = checked;
    restoring = true;
    let result;
    try {
      result = await backup.apply(buffer, mode, { busy: () => running.size > 0 || !!state.scheduleRunner?.busy?.() });
      checked = null;
    } catch (e) { if (e.httpStatus !== 409) checked = null; throw e; } finally { restoring = false; }
    // Built-ins the backup holds unchanged from an older Lumen get this version's improvements, as at start-up (intent 81).
    try { builtinUpdates.sync(store); retiredAgents.retire(store); } catch (e) { console.error(`Lumen couldn't check its built-ins after a restore: ${e.message}`); }
    return send(res, 200, result);
  }
  if (rid === 'folder' && m === 'POST') {
    await json(req);
    fs.mkdirSync(backup.BACKUP_DIR, { recursive: true });
    openPath(backup.BACKUP_DIR);
    return send(res, 200, { ok: true, path: backup.BACKUP_DIR });
  }
};

module.exports.busy = busy;
