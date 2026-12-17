const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sanitize, findLeaks, rewriteAppHtml } = require('../scripts/tour/sanitize');

const ROOT = 'C:\\Temp\\lumen-tour\\Lumen';
const NEW_ROOT = 'C:\\Users\\Alex\\OneDrive\\Lumen';

test('sanitize replaces root in both separator styles', () => {
  const out = sanitize({ a: 'C:\\Temp\\lumen-tour\\Lumen\\x.xml', b: 'c:/temp/lumen-tour/Lumen/y' }, { root: ROOT, osUser: 'dtomy' });
  assert.strictEqual(out.a, NEW_ROOT + '\\x.xml');
  assert.strictEqual(out.b, NEW_ROOT + '\\y');
});

test('sanitize replaces the OS user', () => {
  const out = sanitize({ user: 'dtomy', s: 'C:\\Users\\dtomy\\x' }, { root: ROOT, osUser: 'dtomy' });
  assert.deepStrictEqual(out, { user: 'alex', s: 'C:\\Users\\alex\\x' });
});

test('sanitize accepts several roots (long and 8.3 short form) and recurses', () => {
  const roots = ['C:\\Users\\dtomy\\AppData\\Local\\Temp\\lumen-tour\\Lumen', 'C:\\Users\\DTOMY~1\\AppData\\Local\\Temp\\lumen-tour\\Lumen'];
  const out = sanitize({ list: ['C:\\Users\\DTOMY~1\\AppData\\Local\\Temp\\lumen-tour\\Lumen\\a.md', { p: 'see c:/users/dtomy/appdata/local/temp/lumen-tour/lumen/b "x"' }], n: 3, z: null }, { root: roots, osUser: 'dtomy' });
  assert.strictEqual(out.list[0], NEW_ROOT + '\\a.md');
  assert.strictEqual(out.list[1].p, 'see ' + NEW_ROOT + '\\b "x"');
  assert.strictEqual(out.n, 3);
  assert.strictEqual(out.z, null);
});

test('sanitize does not mutate its input', () => {
  const input = { s: ROOT + '\\a' };
  sanitize(input, { root: ROOT, osUser: 'dtomy' });
  assert.strictEqual(input.s, ROOT + '\\a');
});

test('findLeaks reports needles', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tour-leaks-'));
  try {
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'a.json'), '{"u":"RunnerAdmin"}');
    fs.writeFileSync(path.join(dir, 'sub', 'b.txt'), 'clean');
    assert.deepStrictEqual(findLeaks(dir, ['runneradmin']), ['a.json: runneradmin']);
    assert.deepStrictEqual(findLeaks(dir, ['nothere']), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('findLeaks skips allowed strings but still reports the rest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tour-leaks-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.html'), '<a href="https://GitHub.com/dtomy/CLIChat">x</a>');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'see github.com/dtomyn and C:\\Users\\dtomy\\x');
    const allow = ['github.com/dtomyn', 'dtomyn.github.io'];
    assert.deepStrictEqual(findLeaks(dir, ['dtomy'], { allow }), ['a.html: dtomy', 'b.txt: dtomy']);
    fs.writeFileSync(path.join(dir, 'a.html'), '<a href="https://GitHub.com/dtomyn/CLIChat">x</a> dtomyn.github.io');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'see github.com/dtomyn');
    assert.deepStrictEqual(findLeaks(dir, ['dtomy'], { allow }), []);
    assert.deepStrictEqual(findLeaks(dir, ['dtomy']).length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rewriteAppHtml makes paths relative and inserts the tour layer', () => {
  const html = '<html><head><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/app.css"></head><body><script src="/vendor/marked.js"></script><script type="module" src="/js/main.js"></script></body></html>';
  const out = rewriteAppHtml(html);
  assert.ok(out.includes('href="app.css"'));
  assert.ok(out.includes('src="vendor/marked.js"'));
  assert.ok(!out.includes('="/'));
  assert.ok(out.indexOf('tour/shim.js') < out.indexOf('js/main.js'));
  assert.ok(out.indexOf('../tour/tour.css') < out.indexOf('</head>'));
});

test('rewriteAppHtml works on the real public/index.html', () => {
  const out = rewriteAppHtml(fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8'));
  assert.ok(!out.includes('="/'), 'no root-absolute attribute remains');
  assert.ok(out.includes('tour/shim.js'));
  assert.ok(out.indexOf('tour/shim.js') < out.indexOf('js/main.js'));
});

test('rewriteAppHtml leaves outside links untouched', () => {
  const out = rewriteAppHtml('<html><head></head><body><a href="https://example.com/x">x</a><script type="module" src="/js/main.js"></script></body></html>');
  assert.ok(out.includes('href="https://example.com/x"'), 'external links untouched');
});

test('sanitize also cleans object keys', () => {
  const out = sanitize({ [ROOT + '\\a.md']: 1, 'dtomy-notes': 2 }, { root: ROOT, osUser: 'dtomy' });
  assert.deepStrictEqual(out, { [NEW_ROOT + '\\a.md']: 1, 'alex-notes': 2 });
});

test('sanitize keeps raw JSON text valid when the root is JSON-escaped', () => {
  const text = JSON.stringify({ p: ROOT + '\\x.xml' });
  const out = sanitize(text, { root: ROOT, osUser: 'dtomy' });
  assert.strictEqual(JSON.parse(out).p, NEW_ROOT + '\\x.xml');
});

// The checkout's folder (C:\DevSource\CLIChat here, D:\a\CLIChat\CLIChat on the build runner) reads as an installed Lumen.
const INSTALL = 'C:\\Users\\Alex\\Lumen';
const repoRoots = (...paths) => paths.map((p) => ({ path: p, to: INSTALL }));

test('sanitize replaces each root with its own replacement', () => {
  const root = [ROOT, ...repoRoots('C:\\DevSource\\CLIChat', 'D:\\a\\CLIChat\\CLIChat')];
  const out = sanitize({
    notebook: ROOT + '\\plan.xml',
    skill: 'C:\\DevSource\\CLIChat\\skills\\excel\\SKILL.md',
    ci: 'd:/a/CLIChat/CLIChat/skills/excel/SKILL.md',
    both: `see ${ROOT}\\a and C:\\DevSource\\CLIChat\\agents\\b.json`,
    url: 'https://github.com/dtomyn/CLIChat',
  }, { root, osUser: 'dtomy' });
  assert.deepStrictEqual(out, {
    notebook: NEW_ROOT + '\\plan.xml',
    skill: INSTALL + '\\skills\\excel\\SKILL.md',
    ci: INSTALL + '\\skills\\excel\\SKILL.md',
    both: `see ${NEW_ROOT}\\a and ${INSTALL}\\agents\\b.json`,
    url: 'https://github.com/dtomyn/CLIChat', // the public repository's address is not a folder
  });
  // JSON-escaped text stays valid with a per-root replacement too.
  const text = sanitize(JSON.stringify({ p: 'C:\\DevSource\\CLIChat\\x' }), { root, osUser: 'dtomy' });
  assert.strictEqual(JSON.parse(text).p, INSTALL + '\\x');
});

test('sanitize puts a nested root first whatever its replacement', () => {
  const root = [...repoRoots('C:\\Work'), { path: 'C:\\Work\\Inner', to: 'X:\\Other' }];
  assert.strictEqual(sanitize('C:\\Work\\Inner\\a', { root }), 'X:\\Other\\a');
  assert.strictEqual(sanitize('C:\\Work\\b', { root }), INSTALL + '\\b');
});

test('findLeaks finds the checkout folder in every form, and the repository address is still allowed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tour-leaks-'));
  try {
    const repo = 'C:\\DevSource\\CLIChat';
    const needles = [repo, repo.replace(/\\/g, '\\\\'), repo.replace(/\\/g, '/')];
    const allow = ['github.com/dtomyn', 'dtomyn.github.io'];
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ p: repo + '\\skills\\x' }));
    fs.writeFileSync(path.join(dir, 'b.txt'), 'c:/devsource/clichat/agents');
    fs.writeFileSync(path.join(dir, 'c.html'), '<a href="https://github.com/dtomyn/CLIChat">x</a> https://dtomyn.github.io/CLIChat/');
    assert.deepStrictEqual(findLeaks(dir, needles, { allow }).sort(), ['a.json: C:\\\\DevSource\\\\CLIChat', 'b.txt: C:/DevSource/CLIChat']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
