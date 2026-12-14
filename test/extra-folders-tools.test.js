// Lumen's Office tools in a chat that may use other folders besides its project folder: files there can be read,
// found by name, listed and (in an editing chat) changed; files outside every folder stay out of reach; output and
// "See changes" copies stay with the folder that holds the file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-extra-tools-'));
const P = path.join(temp, 'project');
const T = path.join(temp, 'team');
const O = path.join(temp, 'outside');
for (const d of [P, T, O]) fs.mkdirSync(d);
process.env.OFFICE_MCP_ROOT = P;
process.env.OFFICE_MCP_FOLDERS = JSON.stringify([T]);
delete process.env.OFFICE_MCP_READONLY;
delete process.env.LUMEN_SNAPSHOT_DIR;
const excel = require('../tools/excel');
const { TOOLS } = require('../tools/office-mcp');
const tool = (name) => TOOLS.find((t) => t.name === name);
const { citePath } = require('../tools/confine');
const controls = require('../tools/controls');
const drift = require('../tools/drift');
const fwd = (p) => p.split(path.sep).join('/');
const sheet = (value) => [{ name: 'Budget', columns: ['Item', 'Cost'], rows: [[value, 10]] }];
test.after(() => { delete process.env.OFFICE_MCP_ROOT; delete process.env.OFFICE_MCP_FOLDERS; delete process.env.LUMEN_SNAPSHOT_DIR; fs.rmSync(temp, { recursive: true, force: true }); });

test.before(async () => {
  await excel.write(path.join(T, 'plan.xlsx'), sheet('Licences'));
  await excel.write(path.join(O, 'secret.xlsx'), sheet('Salaries'));
  fs.writeFileSync(path.join(P, 'notes.md'), '# Notes');
});

test('a tool reads a file in another of the chat\'s folders by its full path', async () => {
  const r = await tool('read_spreadsheet').run({ path: path.join(T, 'plan.xlsx') });
  assert.match(JSON.stringify(r), /Licences/);
});

test('a file name alone is found in any of the chat\'s folders', async () => {
  const r = await tool('read_spreadsheet').run({ path: 'plan.xlsx' });
  assert.match(JSON.stringify(r), /Licences/);
});

test('files outside every folder are refused, also through a link in another folder', async () => {
  await assert.rejects(async () => tool('read_spreadsheet').run({ path: path.join(O, 'secret.xlsx') }), /outside the folders this chat can use/);
  fs.symlinkSync(O, path.join(T, 'out'), 'junction');
  try {
    await assert.rejects(async () => tool('read_spreadsheet').run({ path: path.join(T, 'out', 'secret.xlsx') }), /outside the folders this chat can use/);
    await assert.rejects(async () => tool('read_spreadsheet').run({ path: 'secret.xlsx' }), /Can't find/); // the name lookup doesn't follow it either
  } finally { fs.rmSync(path.join(T, 'out'), { recursive: true, force: true }); }
});

test('list_office_files covers every folder, other folders\' files with full paths', () => {
  const list = tool('list_office_files').run({});
  assert.match(list, /^notes\.md /m);
  assert.ok(list.split('\n').some((l) => l.startsWith(`${path.join(T, 'plan.xlsx')} `)), list);
  assert.doesNotMatch(list, /secret/);
});

test('an update in another folder keeps its "See changes" copy in that folder', async () => {
  process.env.LUMEN_SNAPSHOT_DIR = path.join(P, '.lumen', 'snapshots', 'm1');
  try {
    await tool('update_spreadsheet').run({ path: path.join(T, 'plan.xlsx'), updates: [{ cell: 'A2', value: 'Hardware' }] });
  } finally { delete process.env.LUMEN_SNAPSHOT_DIR; }
  const copy = path.join(T, '.lumen', 'snapshots', 'm1', 'plan.xlsx');
  assert.ok(fs.existsSync(copy), 'snapshot beside the file');
  assert.equal(fs.existsSync(path.join(P, '.lumen', 'snapshots', 'm1')), false);
  assert.match(JSON.stringify(await excel.read(copy)), /Licences/);
  assert.match(JSON.stringify(await excel.read(path.join(T, 'plan.xlsx'))), /Hardware/);
});

test('a save-as copy in another folder is reported by its full path', async () => {
  const r = await tool('create_spreadsheet').run({ path: path.join(T, 'copy.xlsx'), sheets: sheet('x') });
  assert.match(JSON.stringify(r), /copy\.xlsx/);
  assert.ok(fs.existsSync(path.join(T, 'copy.xlsx')));
  await assert.rejects(async () => tool('create_spreadsheet').run({ path: path.join(O, 'copy.xlsx'), sheets: sheet('x') }), /outside the folders this chat can use/);
  await assert.rejects(async () => tool('create_spreadsheet').run({ path: T, sheets: sheet('x') }), /outside the folders this chat can use|\.xlsx/);
});

test('a read-only chat cannot change files in other folders either', () => {
  const script = `const { TOOLS } = require(${JSON.stringify(path.join(__dirname, '..', 'tools', 'office-mcp'))});
    Promise.resolve().then(() => TOOLS.find((t) => t.name === 'update_spreadsheet').run({ path: ${JSON.stringify(path.join(T, 'plan.xlsx'))}, updates: [{ cell: 'A2', value: 'x' }] }))
      .then(() => console.log('changed'), (e) => console.log(e.message));`;
  const out = execFileSync(process.execPath, ['-e', script], { env: { ...process.env, OFFICE_MCP_ROOT: P, OFFICE_MCP_FOLDERS: JSON.stringify([T]), OFFICE_MCP_READONLY: '1' }, encoding: 'utf8' });
  assert.match(out, /Editing files is turned off for this chat/);
});

test('a plan in another folder keeps its history and updated copy in that folder', async () => {
  fs.copyFileSync(path.join(__dirname, '..', 'demo', 'Contoso CRM Migration.xml'), path.join(T, 'plan.xml'));
  const r = await tool('update_project_plan').run({ path: path.join(T, 'plan.xml'), updates: [{ taskId: 2, percentComplete: 50 }] });
  assert.ok(String(r.saved || r.file || JSON.stringify(r)).includes(T), JSON.stringify(r).slice(0, 300));
  assert.ok(fs.existsSync(path.join(T, '.lumen', 'plan-history')), 'history beside the plan');
  assert.equal(fs.existsSync(path.join(P, '.lumen', 'plan-history')), false);
});

test('an ADR check in another folder names documents from other folders in full', async () => {
  fs.mkdirSync(path.join(T, 'ADRs'), { recursive: true });
  fs.writeFileSync(path.join(T, 'ADRs', 'ADR-001 Use Dataverse.md'), '# ADR-001: Use Dataverse\n\n## Status\nAccepted\n\n## Decision\nUse Dataverse.\n');
  fs.writeFileSync(path.join(P, 'design.md'), '# Design\n\nSee ADR-009 for the storage choice.\n');
  const r = await tool('index_adrs').run({ folder: path.join(T, 'ADRs'), referencedIn: ['design.md'] });
  const unknown = r.findings.unknownReferences.find((u) => u.id === 'ADR-009');
  assert.ok(unknown, JSON.stringify(r.findings));
  assert.equal(unknown.file, path.join(P, 'design.md').split(path.sep).join('/'));
  assert.equal(r.folder, 'ADRs'); // the ADR folder's own files are named relative to the folder that holds them
});

test('a folder whose name holds the list separator reaches the tools as that one folder', () => {
  const odd = path.join(temp, `team${path.delimiter}archive`);
  fs.mkdirSync(odd, { recursive: true });
  fs.writeFileSync(path.join(odd, 'kept.md'), '# Kept');
  const skills = require('../lib/skills');
  const office = skills.toolConfig([{ server: 'office', readTools: ['read_document'], writeTools: [] }], 'read', P, { folders: [odd] }).servers.office;
  const script = `const { TOOLS } = require(${JSON.stringify(path.join(__dirname, '..', 'tools', 'office-mcp'))});
    const read = (p) => Promise.resolve().then(() => TOOLS.find((t) => t.name === 'read_document').run({ path: p })).then(() => 'read', () => 'refused');
    Promise.all([read(${JSON.stringify(path.join(odd, 'kept.md'))}), read(${JSON.stringify(path.join(T, 'notes-team.md'))})]).then((r) => console.log(r.join(',')));`;
  fs.writeFileSync(path.join(T, 'notes-team.md'), '# Team only');
  const out = execFileSync(process.execPath, ['-e', script], { env: { ...process.env, ...office.env }, encoding: 'utf8' });
  assert.equal(out.trim(), 'read,refused'); // "team" next door was never added
});

test('a document published from another folder can be checked for freshness', async () => {
  fs.writeFileSync(path.join(T, 'Guide.md'), '# Team guide\n\nHow we work.\n');
  const pub = await tool('publish_snapshot').run({ sources: [path.join(T, 'Guide.md')], approver: 'Sam Lee', formats: ['html'] });
  assert.equal(pub.published.length, 1, JSON.stringify(pub));
  const r = await tool('check_freshness').run({});
  assert.equal(r.current.length, 1, r.summary);
  assert.doesNotMatch(r.summary, /outside/);
  fs.appendFileSync(path.join(T, 'Guide.md'), 'Changed.\n');
  assert.equal((await tool('check_freshness').run({})).stale.length, 1);
});

test('citePath names a file relative to its folder, and one elsewhere in full', () => {
  assert.equal(citePath(P, path.join(P, 'Plans', 'a.md')), 'Plans/a.md');
  assert.equal(citePath(P, path.join(T, 'b.md')), fwd(path.join(T, 'b.md')));
  assert.equal(citePath(P, path.join(`${P}x`, 'c.md')), fwd(path.join(`${P}x`, 'c.md'))); // a sibling whose name starts the same
  assert.equal(citePath(null, path.join(T, 'b.md')), 'b.md');
});

test('comparing configs across folders cites the other folder\'s file in full and never reads a parent folder as its environment', () => {
  const D = path.join(temp, 'dev', 'Team configs');
  fs.mkdirSync(path.join(P, 'UAT'), { recursive: true });
  fs.mkdirSync(D, { recursive: true });
  fs.writeFileSync(path.join(P, 'UAT', 'app.json'), '{"Url":"https://uat"}');
  fs.writeFileSync(path.join(D, 'app.json'), '{"Url":"https://other"}');
  const r = drift.compareConfigs([path.join(P, 'UAT', 'app.json'), path.join(D, 'app.json')], { root: P, roots: [P, D] });
  assert.ok(!r.environments.some((e) => e.name === 'DEV'), JSON.stringify(r.environments));
  assert.deepEqual(r.environments.flatMap((e) => e.files).sort(), ['UAT/app.json', fwd(path.join(D, 'app.json'))].sort());
});

test('evidence an index names by a path in another chat folder is found; one outside every folder is not', async () => {
  const evidence = path.join(T, 'Evidence');
  fs.mkdirSync(path.join(P, 'Proof'), { recursive: true });
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(path.join(P, 'Proof', 'AC-2 access review.txt'), 'reviewed');
  fs.writeFileSync(path.join(O, 'AC-3 secret.txt'), 'x');
  await excel.write(path.join(evidence, 'Evidence index.xlsx'), [{ name: 'Index', columns: ['File', 'Controls', 'Date'], rows: [
    ['Proof/AC-2 access review.txt', 'AC-2', '2026-12-01'],
    [path.join(O, 'AC-3 secret.txt'), 'AC-3', '2026-12-01'],
  ] }]);
  const sctm = [{ control: 'AC-2', status: 'Implemented', evidence: [], at: 'SCTM!A2' }];
  const r = await controls.indexEvidence(evidence, sctm, { known: ['AC-2', 'AC-3'], root: T, roots: [T, P], asOf: '2026-12-13' });
  // Credited to AC-2 (not only "not missing"): an Implemented control with indexed evidence elsewhere has no gap.
  const ac2 = r.perControl.find((p) => p.control === 'AC-2');
  assert.deepEqual(ac2?.found.map((f) => [f.file, f.how, f.date]), [[fwd(path.join(P, 'Proof', 'AC-2 access review.txt')), 'evidence index', '2026-12-01']]);
  assert.ok(!r.missing.some((m) => m.control === 'AC-2'), JSON.stringify(r.missing));
  assert.ok(r.missing.some((m) => m.control === 'AC-3'), JSON.stringify(r.missing));
});

test('a name that can\'t be found, or that several files share, is reported across the chat\'s folders', async () => {
  await assert.rejects(async () => tool('read_document').run({ path: 'nowhere.md' }), /Can't find "nowhere\.md" in the chat's folders\./);
  fs.writeFileSync(path.join(P, 'dup.md'), 'p');
  fs.writeFileSync(path.join(T, 'dup.md'), 't');
  await assert.rejects(async () => tool('read_document').run({ path: 'gone/dup.md' }), /2 files in the chat's folders have that name/);
});
