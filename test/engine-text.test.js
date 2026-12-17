// Intent 95: engines report `problem` and `steps`; the page words them and sorts reply errors into plain causes.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

// The page's modules are ES modules in a CommonJS package: load the source (it has no imports) as a module.
const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'engine-text.js'), 'utf8');
const load = () => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

test('a missing engine gets one plain sentence, and its steps become numbered text', async () => {
  const { problemSentence, stepsText, hasSteps } = await load();
  const p = { id: 'copilot-cli', name: 'GitHub Copilot', available: false, problem: 'missing', message: 'raw words', steps: [
    { text: 'Open PowerShell.' }, { text: 'Paste this line and press Enter:', command: 'winget install GitHub.Copilot' }] };
  assert.equal(problemSentence(p), "GitHub Copilot isn't set up on this computer yet. You, or your IT team, can set it up in a few minutes.");
  assert.ok(hasSteps(p));
  const text = stepsText(p);
  assert.match(text, /^1\. Open PowerShell\.$/m);
  assert.match(text, /^2\. Paste this line and press Enter:\n {3}winget install GitHub\.Copilot$/m);
  assert.match(text, /Check again/);
});

test('an engine that gives only a message is shown as before', async () => {
  const { problemSentence, hasSteps } = await load();
  const p = { name: 'Other', available: false, message: 'Not reachable.' };
  assert.equal(problemSentence(p), 'Not reachable.');
  assert.equal(hasSteps(p), false);
  assert.match(problemSentence({ name: 'Claude Code', problem: 'signedOut' }), /signed out of Claude Code/);
});

test('reply errors are sorted into plain causes, and unknown text is left alone', async () => {
  const { classifyError } = await load();
  assert.match(classifyError('Error: 401 unauthorized', 'Claude Code').title, /signed out of Claude Code/);
  assert.match(classifyError("GitHub Copilot isn't signed in on this computer. no authentication", 'GitHub Copilot').title, /signed out/);
  assert.match(classifyError("Your GitHub account can't use GitHub Copilot on this computer (check your Copilot subscription). 403", 'X').title, /can't use/);
  assert.match(classifyError('429 rate limit', 'X').next, /few minutes/);
  assert.match(classifyError('getaddrinfo ENOTFOUND api.example.com', 'X').title, /internet/);
  assert.match(classifyError('Claude exited with code 1', 'Claude Code').title, /stopped unexpectedly/);
  // Ordinary failures that share a word with a cause are left as they are (the real text stays visible).
  for (const t of ['workbook not found: budget.xlsx', 'The credential column is missing', 'Policy sheet has no rows', 'Forbidden word list updated',
    'Could not find the network drive', 'The internet-facing API list is empty', 'The busy sheet has 4 rows', 'Rate column is missing', 'Task spawn date is blank']) {
    assert.equal(classifyError(t, 'X'), null, t);
  }
  assert.match(classifyError('spawn claude ENOENT', 'Claude Code').title, /could not be started/);
  assert.equal(classifyError('Microsoft 365: sign-in needed 401'), null);
  assert.equal(classifyError('Something nobody foresaw'), null);
  assert.equal(classifyError(''), null);
});

test('Claude and Copilot report problem and steps when not installed', () => {
  // A child process whose PATH and home folder hold neither engine, so the answer does not depend on this computer.
  const empty = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lumen-noengine-'));
  const code = `Promise.all(['claude-cli', 'copilot-cli'].map((id) => require('./providers/' + id).detect())).then((r) => console.log(JSON.stringify(r)))`;
  const env = { PATH: empty, Path: empty, HOME: empty, USERPROFILE: empty, APPDATA: empty, SystemRoot: process.env.SystemRoot };
  const out = require('child_process').execFileSync(process.execPath, ['-e', code], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' });
  fs.rmSync(empty, { recursive: true, force: true });
  for (const d of JSON.parse(out)) {
    assert.equal(d.available, false);
    assert.equal(d.problem, 'missing');
    assert.ok(d.message, 'the engine still gives its own message');
    assert.ok(d.steps.length >= 3 && d.steps.every((x) => typeof x.text === 'string'));
    assert.ok(d.steps.some((x) => x.command));
  }
});
