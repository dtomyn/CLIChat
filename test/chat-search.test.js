// Intent 84: searching inside chats (lib/server/chat-search.js): every word in the same message, accents and case, the
// excerpt, the cache refresh for a changed file, the limit, and that an excerpt never holds raw HTML.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-chat-search-'));
process.env.LUMEN_DATA = DATA;
const store = require('../lib/store');
const { search } = require('../lib/server/chat-search');

const msgs = (...texts) => texts.map((t, i) => ({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', content: t }));
const make = (title, texts, extra = {}) => store.conversations.create({ title, messages: msgs(...texts), ...extra });

test('every word must be in the same message, and the excerpt shows them in bold', () => {
  const c = make('Weekly notes', ['Hello', 'Hi', 'Status please', 'ok', 'The vendor asked for a two-week extension on delivery.']);
  make('Other', ['the vendor is fine', 'an extension is not needed']); // the words are in different messages
  const { results } = search('vendor extension');
  assert.deepEqual(results.map((r) => r.id), [c.id]);
  assert.equal(results[0].messageId, 'm4');
  assert.match(results[0].excerpt, /<b>vendor<\/b>/);
  assert.match(results[0].excerpt, /<b>extension<\/b>/);
  assert.equal(results[0].title, 'Weekly notes');
  assert.equal(results[0].more, 0);
  assert.equal(results[0].last, true);
});

test('case and accents are ignored, in the query and in the text', () => {
  const c = make('Cafe', ['We met at the CAFÉ in São Paulo']);
  assert.ok(search('cafe sao').results.some((r) => r.id === c.id));
  assert.ok(search('CAFÉ').results.some((r) => r.id === c.id));
  const hit = search('sao paulo').results.find((r) => r.id === c.id);
  assert.match(hit.excerpt, /<b>São<\/b> <b>Paulo<\/b>/); // the original spelling is shown
});

test('a chat with several matching messages is one row with "more"', () => {
  const c = make('Many', ['budget one', 'budget two', 'budget three', 'nothing']);
  const hit = search('budget').results.find((r) => r.id === c.id);
  assert.equal(hit.more, 2);
  assert.equal(hit.messageId, 'm2'); // the newest matching message
  assert.equal(hit.last, false);
});

test('an excerpt never holds raw HTML', () => {
  const c = make('Html', ['Try <script>alert(1)</script> & <img src=x onerror=boom> with the word zebra here']);
  const hit = search('zebra').results.find((r) => r.id === c.id);
  assert.ok(!/<script|<img/.test(hit.excerpt), hit.excerpt);
  assert.ok(hit.excerpt.includes('&lt;') && hit.excerpt.includes('<b>zebra</b>'));
  const inTag = search('script').results.find((r) => r.id === c.id);
  assert.ok(!/<script/.test(inTag.excerpt) && inTag.excerpt.includes('<b>script</b>'));
});

test('the names of files a reply saved are searched', () => {
  const c = store.conversations.create({ title: 'Files', messages: [{ id: 'a', role: 'assistant', content: 'Done.', files: ['C:\\proj\\Quarterly-Forecast.xlsx'] }] });
  assert.deepEqual(search('forecast xlsx').results.map((r) => r.id), [c.id]);
});

test('an edited chat is found by its new text, and a removed chat is gone', () => {
  const c = make('Edit me', ['plain text']);
  assert.equal(search('quokka').results.length, 0);
  const saved = store.conversations.get(c.id);
  saved.messages.push({ id: 'new', role: 'user', content: 'a quokka appeared' });
  const file = path.join(DATA, 'conversations', `${c.id}.json`);
  fs.writeFileSync(file, JSON.stringify(saved));
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000)); // make sure the modified time moved
  assert.deepEqual(search('quokka').results.map((r) => r.messageId), ['new']);
  store.conversations.remove(c.id);
  assert.equal(search('quokka').results.length, 0);
});

test('newest chats first, at most the limit, and "truncated" says more were left out', () => {
  for (let i = 0; i < 5; i++) store.conversations.save({ id: `lim-${i}`, title: `Lim ${i}`, messages: msgs('limitword here'), updatedAt: 1000 + i }, { touch: false });
  const r = search('limitword', 3);
  assert.deepEqual(r.results.map((x) => x.id), ['lim-4', 'lim-3', 'lim-2']);
  assert.equal(r.truncated, true);
  assert.equal(search('limitword', 30).truncated, false);
});

test('an empty or blank query finds nothing, and a long one is cut', () => {
  assert.deepEqual(search('   '), { results: [], truncated: false });
  assert.doesNotThrow(() => search('x'.repeat(5000)));
});

test('a long chat gives about 120 characters around the match, with ellipses', () => {
  const text = `${'lorem ipsum '.repeat(40)}needle${' dolor sit'.repeat(40)}`;
  const c = make('Long', [text]);
  const hit = search('needle').results.find((r) => r.id === c.id);
  const plain = hit.excerpt.replace(/<\/?b>/g, '');
  assert.ok(plain.startsWith('…') && plain.endsWith('…'));
  assert.ok(plain.length <= 125, plain.length);
  assert.ok(hit.excerpt.includes('<b>needle</b>'));
});

test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));

test('with 500 chats the second search is quick and reads no chat files again', () => {
  const dir = path.join(DATA, 'conversations');
  for (let i = 0; i < 500; i++) fs.writeFileSync(path.join(dir, `bulk-${i}.json`), JSON.stringify({ id: `bulk-${i}`, title: `Bulk ${i}`, updatedAt: i, messages: msgs(`message number ${i} about pelicans`, 'a reply') }));
  assert.equal(search('pelicans', 30).results.length, 30);
  const read = fs.readFileSync; let reads = 0;
  fs.readFileSync = (...a) => { reads += 1; return read.apply(fs, a); };
  const t = Date.now();
  try { assert.equal(search('pelicans', 30).results.length, 30); } finally { fs.readFileSync = read; }
  assert.equal(reads, 0);
  assert.ok(Date.now() - t < 1000, `${Date.now() - t} ms`);
});
