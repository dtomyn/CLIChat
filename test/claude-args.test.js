// The Claude command line Lumen builds for each access level: file tools are switched on with --tools but only ever
// allowed inside the project folder (and the skills' reference files), never by bare name.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { buildArgs, rulePath, allowRules } = require('../providers/claude-cli');

const CWD = 'C:\\Users\\x\\OneDrive\\Lumen\\Client, Plan (v2)';
const SKILLS = 'C:\\DevSource\\CLIChat\\skills';
const win = (opts) => buildArgs({ cwd: CWD, skillsDir: SKILLS, platform: 'win32', ...opts });
const after = (args, flag) => args[args.indexOf(flag) + 1];
const allowed = (args) => after(args, '--allowedTools').split(',');
const BARE_FILE_TOOLS = ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'];

test('Windows folders become Claude permission-rule paths (lower-case drive, special characters as ?)', () => {
  assert.equal(rulePath(CWD, 'win32'), '//c/Users/x/OneDrive/Lumen/Client??Plan??v2?');
  assert.equal(rulePath('D:\\Projects\\Q3\\', 'win32'), '//d/Projects/Q3');
  assert.equal(rulePath('c:\\', 'win32'), '//c');
  assert.equal(rulePath('C:\\Équipe\\Données [old] #1\\a+b\'c', 'win32'), '//c/Équipe/Données??old???1/a?b?c');
  assert.equal(rulePath('/home/sam/My Plans (2026)', 'linux'), '//home/sam/My?Plans??2026?');
  // Nothing in a rule can split the --allowedTools list or close the rule's parentheses.
  assert.doesNotMatch(rulePath('C:\\a, b (c) d\te', 'win32'), /[\s,()]/);
});

test('read access allows file tools only inside the project folder and the skills folder', () => {
  const args = win({ access: 'read' });
  assert.equal(after(args, '--tools'), 'Read,Glob,Grep,WebSearch,WebFetch');
  const rules = allowed(args);
  for (const bare of BARE_FILE_TOOLS) assert.equal(rules.includes(bare), false, `no bare ${bare}`);
  assert.deepEqual(rules, ['WebSearch', 'WebFetch', 'Read(//c/Users/x/OneDrive/Lumen/Client??Plan??v2?/**)', 'Read(//c/DevSource/CLIChat/skills/**)']);
  assert.equal(args.includes('--permission-mode'), false);
});

test('edit access adds an Edit rule for the project folder only', () => {
  const args = win({ access: 'edit' });
  assert.equal(after(args, '--tools'), 'Read,Glob,Grep,Write,Edit,NotebookEdit,WebSearch,WebFetch,TodoWrite');
  const rules = allowed(args);
  for (const bare of BARE_FILE_TOOLS) assert.equal(rules.includes(bare), false, `no bare ${bare}`);
  assert.deepEqual(rules, ['WebSearch', 'WebFetch', 'TodoWrite', 'Read(//c/Users/x/OneDrive/Lumen/Client??Plan??v2?/**)', 'Read(//c/DevSource/CLIChat/skills/**)', 'Edit(//c/Users/x/OneDrive/Lumen/Client??Plan??v2?/**)']);
  assert.equal(after(args, '--permission-mode'), 'acceptEdits');
  assert.equal(rules.some((r) => r.startsWith('Edit(//c/DevSource')), false, 'the skills folder is never writable');
});

test('"Just chat" has no file rules at all; Lumen\'s own tools are still allowed by name', () => {
  const tools = { servers: { lumen: { command: 'node', args: ['lumen-mcp.js'], env: {} } }, allow: [{ server: 'lumen', tool: 'lumen_overview' }] };
  const args = win({ access: 'chat', tools });
  assert.equal(after(args, '--tools'), 'WebSearch,WebFetch');
  assert.deepEqual(allowed(args), ['WebSearch', 'WebFetch', 'mcp__lumen__lumen_overview']);
  assert.ok(args.includes('--strict-mcp-config'));
  assert.deepEqual(allowRules('chat', CWD, SKILLS, 'win32'), ['WebSearch', 'WebFetch']);
});

test('unknown access falls back to read; instructions go in a file when one is given', () => {
  assert.deepEqual(allowed(win({ access: 'nonsense' })), allowed(win({ access: 'read' })));
  const inline = win({ access: 'read', systemPrompt: 'Be brief.' });
  assert.equal(after(inline, '--append-system-prompt'), 'Be brief.');
  const viaFile = win({ access: 'read', systemPrompt: 'Be brief.', systemPromptFile: path.join('C:\\tmp', 'i.md') });
  assert.equal(viaFile.includes('--append-system-prompt'), false);
  assert.equal(after(viaFile, '--append-system-prompt-file'), path.join('C:\\tmp', 'i.md'));
});
