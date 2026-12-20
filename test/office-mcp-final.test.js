// tools/office-mcp.js, final review fixes: the onboarding write tools refuse an Onboarding folder that is a link leading
// out of the notebook; save_quiz makes no file card; the tool descriptions name what the tools return.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-office-final-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));
let n = 0;
const tmp = () => { const d = path.join(temp, `r${n++}`); fs.mkdirSync(d); return d; };

function rpc(root, calls, env = {}) {
  const msgs = [{ jsonrpc: '2.0', id: 0, method: 'tools/list' }, ...calls.map((c, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: c[0], arguments: c[1] } }))];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'tools', 'office-mcp.js')], { env: { ...process.env, OFFICE_MCP_ROOT: root, OFFICE_MCP_READONLY: '0', OFFICE_MCP_FOLDERS: '[]', LUMEN_DATA: path.join(temp, 'data'), LUMEN_SNAPSHOT_DIR: '', ...env } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; if (out.trim().split('\n').length >= msgs.length) child.stdin.end(); });
    child.on('error', reject);
    child.on('close', () => { try { resolve(out.trim().split('\n').map((l) => JSON.parse(l)).sort((a, b) => a.id - b.id).map((m) => m.result)); } catch (e) { reject(new Error(`${e.message}: ${out}`)); } });
    child.stdin.write(msgs.map((m) => JSON.stringify(m)).join('\n') + '\n');
  });
}
const body = (r) => JSON.parse(r.content[0].text);

const FEE_RULES = ['# Fee rules', '', '## Renewal', '',
  'The renewal fee is waived for permit holders aged sixty-five or older.',
  'Late renewals incur a penalty of ten percent after thirty days.',
  'Payment is accepted by credit card or by bank transfer only.', ''].join('\n');
const q = (text, quote, right) => ({ q: text, choices: [right, 'Cash at the counter', 'A cheque in the post', 'Nothing at all'], answer: 0, quote });
const QUESTIONS = [
  q('Who is the renewal fee waived for?', 'The renewal fee is waived for permit holders aged sixty-five or older.', 'Permit holders aged sixty-five or older'),
  q('What happens to late renewals?', 'Late renewals incur a penalty of ten percent after thirty days.', 'A penalty of ten percent after thirty days'),
  q('How is payment accepted?', 'Payment is accepted by credit card or by bank transfer only.', 'Credit card or bank transfer'),
];

test('save_quiz makes no file card: the quiz is on the New here? page', { timeout: 60000 }, async () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'Fee Rules.md'), FEE_RULES);
  const [, r] = await rpc(root, [['save_quiz', { path: 'Fee Rules.md', questions: QUESTIONS }]]);
  assert.ok(!r.isError, r.content[0].text);
  const out = body(r);
  assert.equal(out.saved, undefined, 'no "saved", so the answers never open as a file card');
  assert.equal(out.kept, 3);
  assert.match(out.note, /New here\?/);
  assert.equal(out.quiz, 'Onboarding/Quizzes/Fee Rules.json');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, out.quiz), 'utf8')).questions.length, 3);
});

test('build_onboarding_pack and save_quiz refuse an Onboarding folder that leads out of the notebook', { timeout: 120000 }, async () => {
  const root = tmp(), elsewhere = tmp();
  fs.writeFileSync(path.join(root, 'Fee Rules.md'), FEE_RULES);
  fs.symlinkSync(elsewhere, path.join(root, 'Onboarding'), 'junction');
  const [, pack, quiz] = await rpc(root, [['build_onboarding_pack', { role: 'ba' }], ['save_quiz', { path: 'Fee Rules.md', questions: QUESTIONS }]]);
  for (const r of [pack, quiz]) assert.ok(r.isError && /Onboarding/.test(r.content[0].text) && /outside/.test(r.content[0].text), r.content[0].text);
  assert.deepEqual(fs.readdirSync(elsewhere), [], 'nothing was written through the link');
});

test('save_quiz refuses a linked Quizzes folder or quiz file', { timeout: 120000 }, async () => {
  const root = tmp(), elsewhere = tmp();
  fs.writeFileSync(path.join(root, 'Fee Rules.md'), FEE_RULES);
  fs.mkdirSync(path.join(root, 'Onboarding'));
  fs.symlinkSync(elsewhere, path.join(root, 'Onboarding', 'Quizzes'), 'junction');
  const [, r] = await rpc(root, [['save_quiz', { path: 'Fee Rules.md', questions: QUESTIONS }]]);
  assert.ok(r.isError && /Quizzes/.test(r.content[0].text) && /outside/.test(r.content[0].text), r.content[0].text);
  assert.deepEqual(fs.readdirSync(elsewhere), [], 'nothing was written through the junction');
});

test('the tool descriptions name what the tools return', () => {
  const { TOOLS } = require('../tools/office-mcp');
  const desc = (name) => TOOLS.find((t) => t.name === name).description;
  assert.match(desc('build_video_briefing'), /decisions-1, decisions-2, decisions-3/);
  assert.match(desc('program_terms'), /a term whose meanings disagree: two expansions, two definitions, or a definition against an expansion; each meaning is in `meanings` with its kind and sources/);
  assert.match(desc('who_to_ask'), /`why\[\]\.how`[^.]*`role`/);
});

test('briefing settings fall back to the data folder beside Lumen', () => {
  const src = fs.readFileSync(path.join(ROOT, 'tools', 'office-mcp.js'), 'utf8');
  const fn = src.slice(src.indexOf('function briefingSettings()'), src.indexOf('const write ='));
  assert.match(fn, /process\.env\.LUMEN_DATA \|\| path\.join\(__dirname, '\.\.', 'data'\)/);
});
