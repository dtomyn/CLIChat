// How the Claude and Copilot providers start, feed, read and stop their engine, run against a stand-in engine
// (test/fixtures/stream-engine.js) instead of a real AI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ENGINE = path.join(__dirname, 'fixtures', 'stream-engine.js');
process.env.CLAUDE_CLI_PATH = ENGINE;
process.env.COPILOT_CLI_PATH = ENGINE;
const claude = require('../providers/claude-cli');
const copilot = require('../providers/copilot-cli');
const cli = require('../lib/cli-bin');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-provider-'));
const BIG = 'x'.repeat(200 * 1024); // more than a pipe holds, so writing it waits for the engine to read
// Over the operating system's limit for one command line (Windows) or one argument (macOS, Linux).
const TOO_LONG = 'Be thorough. '.repeat(Math.ceil((process.platform === 'win32' ? 40000 : 140000) / 13));

function setup({ mode = 'echo', help = '' } = {}) {
  process.env.LUMEN_TEST_ENGINE = mode;
  process.env.LUMEN_TEST_ENGINE_HELP = help;
  const mark = path.join(tmp, `mark-${Math.random().toString(36).slice(2)}.txt`);
  process.env.LUMEN_TEST_ENGINE_MARK = mark;
  claude._resetHelp(); copilot._resetHelp();
  return { started: () => (fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8').split('\n').filter(Boolean).length : 0) };
}

async function turn(provider, opts = {}) {
  const events = [];
  await provider.run({ prompt: 'Hello', cwd: tmp, access: 'read', ...opts }, (ev) => events.push(ev));
  const of = (type) => events.filter((e) => e.type === type);
  const text = of('text').map((e) => e.text).join('');
  let echo = null;
  try { echo = JSON.parse(text); } catch {}
  return { events, of, text, echo };
}

for (const [name, provider] of [['Claude', claude], ['Copilot', copilot]]) {
  test(`${name}: an engine that exits before reading a long prompt is reported, and Lumen keeps running`, async () => {
    const run = setup({ mode: 'exit-early' });
    const { of } = await turn(provider, { prompt: BIG });
    assert.equal(run.started(), 1);
    assert.equal(of('error').length, 1);
    assert.match(of('error')[0].message, /unknown option/);
  });

  test(`${name}: Stop while the engine is still starting with a long prompt ends the turn quietly`, async () => {
    setup({ mode: 'slow-start' });
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 400);
    const { of } = await turn(provider, { prompt: BIG, signal: ac.signal });
    assert.equal(of('error').length, 0);
  });

  test(`${name}: characters split between two chunks of output arrive intact`, async () => {
    setup({ mode: 'utf8' });
    const { text, of } = await turn(provider);
    assert.equal(of('error').length, 0);
    assert.equal(text.includes('�'), false, 'no replacement characters');
    assert.equal(text, 'é—’ résumé café '.repeat(20000));
  });

  test(`${name}: Stop pressed while Lumen checks the engine's options means the engine never starts`, async () => {
    const run = setup({ help: 'slow' });
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 100);
    const { events } = await turn(provider, { signal: ac.signal });
    assert.equal(run.started(), 0);
    assert.deepEqual(events.filter((e) => e.type !== 'connection'), []);
  });
}

test('Claude: file tools are allowed only inside the chat\'s folder on the real command line', async () => {
  setup();
  const { echo } = await turn(claude, { access: 'edit' });
  const allowed = echo.args[echo.args.indexOf('--allowedTools') + 1].split(',');
  for (const bare of ['Read', 'Glob', 'Grep', 'Write', 'Edit']) assert.equal(allowed.includes(bare), false);
  assert.ok(allowed.includes(`Read(${claude.rulePath(tmp)}/**)`));
  assert.ok(allowed.includes(`Edit(${claude.rulePath(tmp)}/**)`));
});

test('Claude: instructions go in a temporary file when the engine can read one, which is removed afterwards', async () => {
  setup({ help: 'file' });
  const systemPrompt = 'Answer in plain English. '.repeat(2000);
  const { echo, of } = await turn(claude, { systemPrompt });
  assert.equal(of('error').length, 0);
  assert.equal(echo.args.includes('--append-system-prompt'), false);
  assert.equal(echo.instructionsLength, systemPrompt.length);
  assert.equal(path.dirname(echo.instructionsFile), os.tmpdir());
  assert.match(path.basename(echo.instructionsFile), /^lumen-instructions-[0-9a-f-]{36}\.md$/);
  assert.equal(fs.existsSync(echo.instructionsFile), false, 'the file is removed when the turn ends');
});

test('Claude: an older engine gets the instructions on the command line', async () => {
  setup();
  const { echo } = await turn(claude, { systemPrompt: 'Be brief.' });
  assert.equal(echo.args[echo.args.indexOf('--append-system-prompt') + 1], 'Be brief.');
  assert.equal(echo.instructionsFile, null);
});

test('Claude: instructions too long for the command line get a plain message and the engine is not started', async () => {
  const run = setup();
  const { of } = await turn(claude, { systemPrompt: TOO_LONG });
  assert.equal(run.started(), 0);
  assert.equal(of('error').length, 1);
  assert.match(of('error')[0].message, /too long for Claude to start/);
  assert.doesNotMatch(of('error')[0].message, /\b(CLI|session|token)\b/i);
  // The same instructions work once the engine reads them from a file.
  const ok = setup({ help: 'file' });
  const second = await turn(claude, { systemPrompt: TOO_LONG });
  assert.equal(ok.started(), 1);
  assert.equal(second.of('error').length, 0);
  assert.equal(second.echo.instructionsLength, TOO_LONG.length);
});

test('Claude: a failed options check is tried again on the next turn', async () => {
  setup({ help: 'fail' });
  const first = await turn(claude, { systemPrompt: 'Be brief.' });
  assert.equal(first.echo.instructionsFile, null);
  process.env.LUMEN_TEST_ENGINE_HELP = 'file'; // no reset: the failed check must not have been kept
  const second = await turn(claude, { systemPrompt: 'Be brief.' });
  assert.ok(second.echo.instructionsFile);
});

test('Copilot: a failed options check is tried again on the next turn', async () => {
  setup({ help: 'fail' });
  const first = await turn(copilot);
  assert.ok(first.echo.args.some((a) => a.startsWith('--resume=')));
  process.env.LUMEN_TEST_ENGINE_HELP = '';
  const second = await turn(copilot);
  assert.ok(second.echo.args.includes('--session-id'));
});

test('Claude: a conversation the engine no longer has is reported as lost, not as an error', async () => {
  setup({ mode: 'resume-lost' });
  const { of } = await turn(claude, { sessionId: 'gone-123' });
  assert.equal(of('session_lost').length, 1);
  assert.equal(of('error').length, 0);
  const fresh = await turn(claude); // without a conversation to continue the engine answers
  assert.equal(fresh.of('session_lost').length, 0);
  assert.deepEqual(fresh.of('session').map((e) => e.id), ['claude-session-1']);
});

test('Claude: a folder that does not exist gives one error, not two', async () => {
  setup();
  const { of } = await turn(claude, { cwd: path.join(tmp, 'missing-folder') });
  assert.equal(of('error').length, 1);
  assert.match(of('error')[0].message, /^Could not start Claude/);
});

test('Copilot: a new chat\'s id is kept only when Copilot answered', async () => {
  setup({ mode: 'session-error' });
  const failed = await turn(copilot);
  assert.equal(failed.of('session').length, 0);
  assert.equal(failed.of('error').length, 1);
  setup();
  const ok = await turn(copilot);
  assert.equal(ok.of('session').length, 1);
  assert.equal(ok.events.at(-1).type, 'session', 'reported once the turn has finished');
});

test('Copilot: odd tool events (no arguments, a path that is not text, edits that are not a list) are skipped safely', async () => {
  setup({ mode: 'bad-event' });
  const { of, echo } = await turn(copilot);
  assert.ok(echo, 'the answer still arrives');
  assert.equal(of('tool').length, 2);
  assert.equal(of('tool').every((t) => t.file === undefined), true);
  assert.equal(of('file').length, 0);
  assert.equal(of('error').length, 0);
});

test('helper completions: Claude runs with no tools and none of the person\'s own tool servers', async () => {
  setup();
  const echo = JSON.parse(await claude.complete({ prompt: 'Name this chat' }));
  assert.deepEqual(echo.args.slice(echo.args.indexOf('--tools'), echo.args.indexOf('--tools') + 2), ['--tools', '']);
  assert.ok(echo.args.includes('--strict-mcp-config'));
  assert.equal(echo.args[echo.args.indexOf('--mcp-config') + 1], '{"mcpServers":{}}');
  assert.equal(echo.inputLength, 'Name this chat'.length);
  setup();
  const copilotEcho = JSON.parse(await copilot.complete({ prompt: 'Name this chat' }));
  assert.equal(copilotEcho.inputLength, 'Name this chat'.length);
});

test('engine messages shown to people avoid "CLI", "session" and "token"', async () => {
  const words = /\b(CLI|session|token)s?\b/i;
  for (const p of [claude, copilot]) {
    assert.doesNotMatch(p.vendor, words);
    assert.doesNotMatch(p.description, words);
  }
  setup({ mode: 'no-version' }); // the engine can't be run: the same answer as when it isn't installed
  for (const p of [claude, copilot]) {
    const missing = await p.detect();
    assert.equal(missing.available, false);
    assert.match(missing.message, /isn't installed on this computer/);
    assert.doesNotMatch(missing.message, words);
  }
});

test('command lines too long for the operating system are recognised', () => {
  assert.equal(cli.tooLong({ command: 'claude.exe', args: ['-p', 'x'.repeat(31000)] }, 'win32'), false);
  assert.equal(cli.tooLong({ command: 'claude.exe', args: ['-p', 'x'.repeat(33000)] }, 'win32'), true);
  // Quotes are escaped on the way, which makes the line longer.
  assert.equal(cli.tooLong({ command: 'claude.exe', args: ['"'.repeat(16500)] }, 'win32'), true);
  assert.equal(cli.tooLong({ command: 'cmd.exe', args: ['/d', '/s', '/c', 'x'.repeat(8100)], options: { windowsVerbatimArguments: true } }, 'win32'), true);
  assert.equal(cli.tooLong({ command: 'claude', args: ['x'.repeat(100000), 'y'.repeat(100000)] }, 'linux'), false);
  assert.equal(cli.tooLong({ command: 'claude', args: ['x'.repeat(131072)] }, 'linux'), true);
});

test('Stop also ends what the engine started (macOS and Linux)', { skip: process.platform === 'win32' && 'Windows ends child processes with their parent by itself' }, async () => {
  // A stand-in for npm's loader: it starts the real program as a child and doesn't pass signals on.
  const loader = spawn(process.execPath, ['-e', `
    const { spawn } = require('child_process');
    const inner = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    process.on('SIGTERM', () => {});
    console.log(inner.pid);
    setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'ignore'] });
  const innerPid = Number(await new Promise((resolve) => loader.stdout.once('data', (d) => resolve(String(d).trim()))));
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.equal(alive(innerPid), true);
  const closed = new Promise((resolve) => loader.on('close', resolve));
  cli.stop(loader);
  setTimeout(() => { try { loader.kill('SIGKILL'); } catch {} }, 3000); // the loader ignores SIGTERM in this stand-in
  await closed;
  for (let i = 0; i < 50 && alive(innerPid); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(alive(innerPid), false, 'the program the loader started is stopped too');
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('Claude and Copilot: other folders are passed as working folders, except in "Just chat"', async () => {
  assert.deepEqual(copilot.folderArgs(['D:\\A', 'E:\\B']), ['--add-dir', 'D:\\A', '--add-dir', 'E:\\B']);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-provider-other-'));
  const addDirs = (args) => args.flatMap((a, i) => (a === '--add-dir' ? [args[i + 1]] : []));
  for (const provider of [claude, copilot]) {
    setup();
    const { echo } = await turn(provider, { access: 'edit', folders: [other] });
    assert.deepEqual(addDirs(echo.args), [other], provider.id);
    setup();
    const chat = await turn(provider, { access: 'chat', folders: [other] });
    assert.deepEqual(addDirs(chat.echo.args), [], provider.id);
  }
  fs.rmSync(other, { recursive: true, force: true });
});
