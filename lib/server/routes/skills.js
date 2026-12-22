// Lumen server: skills (intent 15) and the person's own skills (plan 32, intent 101). Built-in skills are read-only.
//   GET    /api/skills                     every skill (built-in first), as the agent builder lists them
//   GET    /api/skills/tools               the tools a skill of yours may switch on, with plain names
//   POST   /api/skills                     a new skill from the editor's fields (JSON); with `from`, a copy of that built-in
//                                           or team skill (a team skill's files all come along)
//   GET    /api/skills/:id/draft           a built-in or team skill as the editor's fields, to start a skill of yours from it
//   POST   /api/skills/upload?name=…       a SKILL.md or a .zip of a skill folder (raw body)
//   PUT    /api/skills/:id                 the editor's fields again
//   DELETE /api/skills/:id                 moves the folder to data/trash/skills/
//   GET    /api/skills/:id/export          a zip of the folder
//   POST   /api/skills/:id/files?kind=&name=   adds a reference, template or program file (raw body)
//   DELETE /api/skills/:id/files?path=     removes one file (to the trash)
//   GET    /api/skills/:id/files?path=     one file of a skill of yours as text (View, for programs)
//   GET    /api/skills/:id/programs        whether the skill may run its programs: { supported, state, short, dataInFolder,
//                                           sandbox (Release 3: runs in the MXC sandbox here), network (its hosts) }
//   POST   /api/skills/:id/programs        allow it to run its programs, as its folder is now (plan 32, Release 2)
//   DELETE /api/skills/:id/programs        stop allowing it
//   POST   /api/skills/:id/file-types      a team skill: { on } whether it joins chats by its file types on this computer
// Team skills (team-…, the team library's copies) are read-only: changing, deleting, files and export are refused.
const skills = require('../../skills');
const userSkills = require('../../user-skills');
const { toolTitle } = require('../../tool-labels');
const store = require('../../store');
const trust = require('../../skill-trust');
const skillScripts = require('../../skill-scripts');
const { httpError, json, readBody, send } = require('../http-util');

// What the page gets for a skill: never its file paths; the person's own and the team's also with their instructions.
function shown(s) {
  const base = { id: s.id, title: s.title, emoji: s.emoji, description: s.description, extensions: s.extensions, source: s.source || 'builtin', server: s.server,
    references: (s.references || []).map((r) => ({ rel: r.rel })) };
  if (s.source === 'team') {
    return { ...base, origin: s.origin, body: s.body, tools: s.tools, dropped: s.dropped, fileTypes: s.fileTypes, autoExtensions: s.autoExtensions,
      templates: s.templates, scripts: s.scripts, network: s.network || [], sharedBy: s.sharedBy, sharedAt: s.sharedAt, readOnly: true, copyable: true };
  }
  if (s.source !== 'user') return { ...base, copyable: copyable(s) };
  return { ...base, origin: s.origin, body: s.body, bytes: s.bytes, budget: userSkills.LIMITS.budget, tools: s.tools, dropped: s.dropped,
    fileTypes: s.fileTypes, autoExtensions: s.autoExtensions, templates: s.templates, scripts: s.scripts, refused: s.refused,
    network: s.network || [], networkDropped: s.networkDropped || [] };
}
const find = (id) => skills.all().find((s) => s.id === id);
// A built-in skill a skill of yours can start from: not Lumen's own guide, and only tools a skill of yours may use
// (so not Microsoft 365's).
const copyable = (s) => s.source === 'builtin' && s.id !== skills.GUIDE && (s.grants || []).every((g) => userSkills.SERVERS.includes(g.server));
function builtinToCopy(id, missing = 404) {
  const s = skills.builtins().find((x) => x.id === id);
  if (!s) throw httpError(missing, 'That built-in skill could not be found.');
  if (!copyable(s)) throw httpError(400, 'A skill of yours can\'t start from this one.');
  return s;
}
// A skill of yours can start from a built-in skill or a team skill.
function toCopy(id, missing = 404) {
  if (!userSkills.TEAM_ID_RE.test(id)) return builtinToCopy(id, missing);
  const s = find(id);
  if (s?.source !== 'team') throw httpError(missing, 'That team skill could not be found.');
  return s;
}
// A raw upload: another web page can only send these "simple" types without the browser asking Lumen first.
const SIMPLE = /^(text\/plain|multipart\/form-data|application\/x-www-form-urlencoded)\s*(;|$)/i;
const rawBody = async (req, limit) => {
  if (SIMPLE.test(String(req.headers['content-type'] || ''))) throw httpError(415, 'Send the file as it is (not as a form).');
  return readBody(req, limit);
};
const fail = (e) => { if (e.friendly) throw httpError(e.httpStatus || 400, e.message); throw e; };

/** Handles the request if it is one of these routes; otherwise returns without responding. */
module.exports = async function route(req, res, url, { resource, rid, action, m }) {
  if (resource !== 'skills') return;
  if (!rid && m === 'GET') return send(res, 200, skills.all().map(shown));
  if (rid === 'tools' && m === 'GET') {
    const out = [];
    for (const [server, tools] of skills.catalogue()) for (const [tool, write] of tools) out.push({ id: `${server}:${tool}`, server, tool, write, title: toolTitle(server, tool) });
    const order = ['office', 'lumen', 'ado']; // documents first, then Lumen's own library, then Azure DevOps
    return send(res, 200, out.sort((a, b) => order.indexOf(a.server) - order.indexOf(b.server) || a.title.localeCompare(b.title)));
  }
  try {
    if (!rid && m === 'POST') {
      const fields = await json(req);
      const from = fields?.from ? toCopy(String(fields.from), 400) : null;
      const id = userSkills.create(fields, skills.catalogue(), undefined, from);
      return send(res, 200, shown(find(id)));
    }
    if (rid === 'upload' && m === 'POST') {
      const name = url.searchParams.get('name') || '';
      const id = await userSkills.upload(await rawBody(req, userSkills.LIMITS.zip), name);
      const s = find(id);
      return send(res, 200, { ...shown(s), autoExtensions: false });
    }
    if (!rid) return;
    if (action === 'draft' && m === 'GET') return send(res, 200, userSkills.draftFrom(toCopy(rid)));
    if (action === 'file-types' && m === 'POST') {
      if (!userSkills.TEAM_ID_RE.test(rid) || find(rid)?.source !== 'team') return send(res, 404, { error: 'That team skill could not be found.' });
      const body = await json(req);
      // The tick covers the file types shown now; a type the team adds later needs ticking again.
      userSkills.setTeamFileTypes(rid, body?.on === true ? find(rid).fileTypes : null);
      return send(res, 200, shown(find(rid)));
    }
    if (!action && m === 'PUT') { userSkills.update(rid, await json(req), skills.catalogue()); return send(res, 200, shown(find(rid))); }
    if (!action && m === 'DELETE') { userSkills.remove(rid); await trust.revoke(rid); return send(res, 200, { ok: true }); }
    if (action === 'programs') {
      if (!userSkills.ANY_ID_RE.test(rid) || !find(rid)) return send(res, 404, { error: 'That skill could not be found.' });
      if (m === 'POST') await trust.allow(rid);
      else if (m === 'DELETE') await trust.revoke(rid);
      else if (m !== 'GET') return;
      const checked = await trust.check(rid);
      // Lumen's data folder inside the default project folder or an every-chat folder: the AI could change skills there.
      const settings = store.settings.get();
      const dataInFolder = skillScripts.dataInside([settings.workspace, ...(Array.isArray(settings.extraFolders) ? settings.extraFolders : [])]);
      // Release 3: whether its programs run in the sandbox here, and the internet hosts it names.
      const box = await require('../../skill-sandbox').status();
      return send(res, 200, { supported: trust.supported(), state: checked.state, short: trust.short(checked.hash), dataInFolder, sandbox: box.sandbox, sandboxReason: box.reason || '', network: find(rid).network || [] });
    }
    if (action === 'files' && m === 'GET') {
      if (!find(rid)) return send(res, 404, { error: 'That skill could not be found.' });
      const { rel, full } = userSkills.skillFilePath(rid, url.searchParams.get('path'));
      const buf = await require('fs').promises.readFile(full);
      if (buf.length > 512 * 1024) return send(res, 200, { rel, text: '', tooLarge: true });
      if (buf.subarray(0, 8000).includes(0)) return send(res, 200, { rel, text: '', binary: true });
      return send(res, 200, { rel, text: buf.toString('utf8').replace(/^\uFEFF/, '') });
    }
    if (action === 'export' && m === 'GET') {
      const buffer = await userSkills.exportZip(rid);
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${rid}.zip"`, 'Content-Length': buffer.length, 'Cache-Control': 'no-store' });
      return res.end(buffer);
    }
    if (action === 'files' && m === 'POST') {
      const rel = userSkills.addFile(rid, url.searchParams.get('kind'), url.searchParams.get('name'), await rawBody(req, userSkills.LIMITS.unpacked));
      return send(res, 200, { rel, skill: shown(find(rid)) });
    }
    if (action === 'files' && m === 'DELETE') { userSkills.removeFile(rid, url.searchParams.get('path')); return send(res, 200, { skill: shown(find(rid)) }); }
  } catch (e) { fail(e); }
};
