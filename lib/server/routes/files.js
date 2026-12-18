// Lumen server: Diffs, file status, reply export, uploads and the folder browser.
const fs = require('fs');
const path = require('path');
const store = require('../../store');
const mdExport = require('../../../tools/md-export');
const { WHOLE_DRIVE, chatFolders, folderExists, folderFile, inside, isDriveRoot, resolveWorkspace, samePath, workspaceFile } = require('../workspace');
const { httpError, json, readBody, send } = require('../http-util');
const { diffFiles, diffKind } = require('../lifecycle');
const { stripSuggestion, running } = require('../chat');
const changes = require('../changes');
const { ALL_FILES, OPENABLE, browseFolder, listFolder, openPath } = require('../folders');

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, sub, m, parts }) {
  if (resource === 'diff' && m === 'GET') {
    const ws = await resolveWorkspace(url.searchParams.get('workspace'));
    const a = url.searchParams.get('a'), b = url.searchParams.get('b');
    if (!workspaceFile(a, ws) || !workspaceFile(b, ws)) return send(res, 400, { error: 'Choose two existing files in your project folder.' });
    return send(res, 200, { changes: await diffFiles(path.resolve(ws, a), path.resolve(ws, b)), limit: 500, kind: diffKind(a, b) });
  }
  if (resource === 'file-pair' && m === 'GET') {
    const ws = await resolveWorkspace(url.searchParams.get('workspace')), file = url.searchParams.get('file'), mid = url.searchParams.get('message');
    if (!workspaceFile(file, ws)) return send(res, 400, { error: 'File not found in your project folder.' });
    const full = path.resolve(ws, file), parsed = path.parse(full);
    const original = path.join(parsed.dir, parsed.name.replace(/ \(updated\)$/i, '') + parsed.ext);
    const hasOriginal = original !== full && workspaceFile(original, ws);
    // The reply's own record of its changes (intent 85): its "before" copy, which may be in another of the chat's folders.
    const convId = url.searchParams.get('conversation');
    const conv = typeof convId === 'string' && convId && mid ? store.conversations.get(convId) : null;
    if (conv) {
      const entry = changes.loadManifest(conv.workspace, mid, await chatFolders(conv, store.settings.get()))?.files.find((e) => samePath(e.path, full));
      if (entry?.before && workspaceFile(entry.before, ws)) return send(res, 200, { pair: entry.before });
      // An "(updated)" copy the reply created is compared with its original; any other new file has nothing to compare with.
      if (entry && !entry.existed) return send(res, 200, hasOriginal ? { pair: original } : { pair: '', created: true });
      if (entry && !entry.before) return send(res, 200, { pair: '', noCopy: true });
    }
    const updated = path.join(parsed.dir, parsed.name + ' (updated)' + parsed.ext);
    const snapshot = mid && /^[a-zA-Z0-9-]+$/.test(mid) ? path.join(ws, '.lumen', 'snapshots', mid, path.relative(ws, full)) : '';
    const pair = workspaceFile(snapshot, ws) ? snapshot : hasOriginal ? original : workspaceFile(updated, ws) ? updated : '';
    return send(res, 200, { pair });
  }
  // What a reply changed in the chat's files, and Undo / Redo (intent 85). Only for a reply that has finished, and never
  // while a reply is running in the chat (the engine may be writing). The files come from the reply's record, each
  // checked against the chat's folders; a request can only narrow them down.
  if (resource === 'changes') {
    const read = m === 'GET' && !rid;
    if (!read && !(m === 'POST' && (rid === 'undo' || rid === 'redo'))) return;
    const body = read ? { conversation: url.searchParams.get('conversation'), message: url.searchParams.get('message') } : await json(req);
    const conv = typeof body.conversation === 'string' && body.conversation ? store.conversations.get(body.conversation) : null;
    if (!conv) return send(res, 404, { error: 'That chat could not be found.' });
    const msg = typeof body.message === 'string' ? conv.messages.find((x) => x.id === body.message && x.role === 'assistant') : null;
    if (!msg) return send(res, 404, { error: "That reply isn't in this chat any more." });
    const folders = await chatFolders(conv, store.settings.get());
    if (read) return send(res, 200, (await changes.status(conv.workspace, msg, folders)) || { files: [], none: true });
    // One Undo or Redo at a time per chat; the reply is read again once it is this request's turn.
    let out;
    try {
      out = await changes.serial(conv.id, async () => {
        const now = store.conversations.get(conv.id)?.messages.find((x) => x.id === msg.id && x.role === 'assistant');
        if (!now) return [404, { error: "That reply isn't in this chat any more." }];
        if (now.partial || running.has(conv.id)) return [409, { error: 'Wait for the current reply to finish first.' }];
        const r = await changes[rid](conv.workspace, now, folders, { files: body.files, force: body.force === true });
        const saved = r.done.length ? changes.record(conv.id, now.id, folders, rid === 'undo' ? { undone: r.done } : { redone: r.done }) : now;
        return [200, { ...r, undone: !!saved?.undone, undoneFiles: saved?.undoneFiles || [] }];
      });
    } catch (e) { if (e.status) return send(res, e.status, { error: e.message }); throw e; }
    return send(res, out[0], out[1]);
  }

  if (resource === 'file-status' && m === 'POST') {
    const body = await json(req);
    if (!Array.isArray(body.paths)) return send(res, 400, { error: 'Provide a list of files.' });
    // The chat's folders as the server keeps them (for a draft: the folder plus the every-chat ones), never a list the
    // request names, so pinned files and changed files in other folders are checked too.
    const conv = typeof body.conversationId === 'string' ? store.conversations.get(body.conversationId) : null;
    const folders = await chatFolders({ ...(conv || {}), workspace: await resolveWorkspace(conv ? conv.workspace : body.workspace) }, store.settings.get());
    const found = body.paths.map((p) => folderFile(p, folders));
    return send(res, 200, { exists: found.map(Boolean), mtime: found.map((f) => (f ? fs.statSync(f).mtimeMs : null)) });
  }

  if (resource === 'export' && m === 'POST') {
    const { conversationId, messageId, format } = await json(req);
    if (!['docx', 'xlsx', 'pptx', 'md'].includes(format)) return send(res, 400, { error: 'Choose Word, Excel, PowerPoint or Markdown.' });
    const c = store.conversations.get(conversationId); if (!c) return send(res, 404, { error: 'That chat could not be found.' });
    const msg = c.messages.find((x) => x.id === messageId); if (!msg || !msg.content) return send(res, 404, { error: "That reply isn't in this chat any more." });
    const content = stripSuggestion(msg.content);
    if (format === 'xlsx' && !mdExport.hasTable(content)) return send(res, 400, { error: 'This reply has no tables' });
    const dir = path.join(await resolveWorkspace(c.workspace), 'Exports');
    fs.mkdirSync(dir, { recursive: true });
    const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const stem = `${String(c.title || '').replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').replace(/[. ]+$/, '').slice(0, 80) || 'Lumen reply'} - ${day}`;
    // The file is made first. Choosing its name, saving it and recording it then happen without a wait in between, so two
    // exports at once never choose the same name. Excel writes its own file, so it is made beside the target first.
    const temp = path.join(dir, `.lumen-export-${store.id()}.${format}`);
    let made = null;
    try {
      if (format === 'docx') made = await mdExport.markdownToDocx(content, { title: c.title });
      else if (format === 'md') made = content.trim() + '\n';
      else if (format === 'pptx') made = (await require('../../../tools/pptx').toPptx(content, { title: c.title })).buffer;
      else await mdExport.markdownTablesToXlsx(content, temp);
    } catch (e) { fs.rmSync(temp, { force: true }); return send(res, 500, { error: `Couldn't save the file: ${e.message}` }); }
    let target = path.join(dir, `${stem}.${format}`);
    for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${stem} (${i}).${format}`);
    try {
      if (made === null) fs.renameSync(temp, target); else fs.writeFileSync(target, made, { flag: 'wx' });
    } catch (e) { fs.rmSync(temp, { force: true }); return send(res, 500, { error: `Couldn't save the file: ${e.message}` }); }
    // Keep the file card after a reload, on the chat as saved now (it may have changed while the file was made). A reply
    // running in this chat keeps it too: runTurn takes the earlier messages from the saved chat when it ends.
    const fresh = store.conversations.get(c.id), saved = fresh?.messages.find((x) => x.id === messageId);
    if (saved) { saved.files = [...new Set([...(saved.files || []), target])]; store.conversations.save(fresh); }
    return send(res, 200, { path: target, name: path.basename(target) });
  }

  if (resource === 'upload' && m === 'POST') {
    const ws = await resolveWorkspace(url.searchParams.get('workspace'));
    // searchParams is already decoded; decoding again breaks names such as "100% plan.xlsx".
    const name = path.basename(url.searchParams.get('name') || 'file').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 200) || 'file';
    const dir = path.join(ws, 'Attachments');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { throw httpError(400, `Couldn't save the file: the Attachments folder can't be created (${e.code === 'EACCES' || e.code === 'EPERM' ? 'no permission to write there' : e.message}).`); }
    const body = await readBody(req);
    const { name: stem, ext } = path.parse(name);
    // 'wx' never replaces a file, even one created after the name was chosen (two uploads of the same name at once).
    let target;
    for (let i = 1; ; i++) {
      target = path.join(dir, i === 1 ? name : `${stem} (${i})${ext}`);
      try { fs.writeFileSync(target, body, { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST' || i > 999) throw e; }
    }
    return send(res, 200, { path: target, name: path.basename(target) });
  }

  if (resource === 'folder') {
    if (rid === 'browse' && m === 'GET') { try { return send(res, 200, await browseFolder(url.searchParams.get('path') || '')); } catch (e) { return send(res, 400, { error: e.message }); } }
    if (rid === 'mkdir' && m === 'POST') {
      const { parent, name } = await json(req);
      // Trailing dots go too, so "." and ".." end up empty.
      const clean = String(name || '').trim().replace(/[<>:"/\\|?*]/g, '').replace(/[. ]+$/, '');
      if (!clean || !(await folderExists(parent))) return send(res, 400, { error: 'Type a name for the new folder.' });
      const target = path.join(parent, clean);
      try { fs.mkdirSync(target, { recursive: true }); } catch (e) { return send(res, 400, { error: `Couldn't create the folder: ${e.message}` }); }
      return send(res, 200, { path: target });
    }
    if (rid === 'open' && m === 'POST') {
      const { path: p, workspace } = await json(req);
      const ws = await resolveWorkspace(workspace);
      let target = ws;
      try {
        const abs = path.resolve(ws, String(p || '')), root = fs.realpathSync(ws), within = (x, dir) => x === dir || inside(x, dir);
        // Checked as written before the disk is, so a path elsewhere (such as \\server\share) is never looked up.
        if (within(abs, path.resolve(ws)) || within(abs, root)) {
          const real = fs.realpathSync(abs);
          if (within(real, root)) target = real;
        }
      } catch {}
      // Opening a script or program would run it. The AI can write files here, so show those in their folder instead.
      if (target !== ws && fs.statSync(target).isFile() && !OPENABLE.test(target)) target = path.dirname(target);
      if (fs.existsSync(target)) openPath(target);
      return send(res, 200, { ok: true });
    }
    if (rid === 'files' && m === 'GET') {
      // strict: list exactly this folder (one of a chat's other folders), never the default notebook in its place.
      if (url.searchParams.has('strict') && isDriveRoot(url.searchParams.get('workspace'))) return send(res, 400, { error: WHOLE_DRIVE });
      if (url.searchParams.has('strict') && !(await folderExists(url.searchParams.get('workspace')))) return send(res, 404, { error: "That folder can't be found." });
      const ws = await resolveWorkspace(url.searchParams.get('workspace')); const all = url.searchParams.has('all'); const files = listFolder(ws, 0, [], ws, all).sort((a, b) => b.mtime - a.mtime); return send(res, 200, { workspace: ws, files: all ? files : files.slice(0, 60), ...(all && files.length >= ALL_FILES ? { truncated: true } : {}) }); }
    if (rid === 'check' && m === 'POST') { const { path: p } = await json(req); return send(res, 200, { ok: await folderExists(p) }); }
  }
};
