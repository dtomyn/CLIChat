const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mergeRecordings } = require('../scripts/tour/recording');

const FILM = 'C:\\DevSource\\CLIChat\\film\\.work\\Lumen';
const FILM2 = 'C:\\DevSource\\CLIChat\\film\\.work-workflow-tour\\Lumen';

function makeSource(dir, name, rec, artifacts) {
  const d = path.join(dir, name);
  fs.mkdirSync(path.join(d, 'artifacts'), { recursive: true });
  fs.writeFileSync(path.join(d, 'recording.json'), JSON.stringify(rec));
  for (const [f, text] of Object.entries(artifacts || {})) fs.writeFileSync(path.join(d, 'artifacts', f), text);
  return path.join(d, 'recording.json');
}
const withTmp = (fn) => () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tour-rec-'));
  try { fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test('mergeRecordings remaps file paths everywhere in a run', withTmp((dir) => {
  const src = makeSource(dir, 'a', {
    runs: { k1: [{ prompt: 'p ' + FILM, events: [{ type: 'file', path: FILM + '\\P\\t.xlsx' }, { type: 'tool', file: FILM2 + '\\Q\\u.md' }], files: { [FILM + '\\P\\t.xlsx']: 'k-t.xlsx' } }] },
    completes: {},
  }, { 'k-t.xlsx': 'DATA' });
  const out = path.join(dir, 'out', 'recording.json');
  const r = mergeRecordings({ sources: [src], targetRoot: 'D:\\tmp\\Lumen', outFile: out });
  assert.deepStrictEqual(r, { runs: 1, completes: 0 });
  const rec = JSON.parse(fs.readFileSync(out, 'utf8'));
  const run = rec.runs.k1[0];
  assert.deepStrictEqual(Object.keys(run.files), ['D:\\tmp\\Lumen\\P\\t.xlsx']);
  assert.strictEqual(run.events[0].path, 'D:\\tmp\\Lumen\\P\\t.xlsx');
  assert.strictEqual(run.events[1].file, 'D:\\tmp\\Lumen\\Q\\u.md');
  assert.strictEqual(run.prompt, 'p ' + FILM, 'prompt preview untouched');
  assert.ok(rec.runs.k1, 'run keys unchanged');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'out', 'artifacts', 'k-t.xlsx'), 'utf8'), 'DATA');
}));

test('mergeRecordings keeps both answers for a repeated key', withTmp((dir) => {
  const a = makeSource(dir, 'a', { runs: { dup: [{ events: [{ n: 1 }] }] }, completes: { c: [{ result: 'x' }] } });
  const b = makeSource(dir, 'b', { runs: { dup: [{ events: [{ n: 2 }] }] }, completes: {} });
  const out = path.join(dir, 'out', 'recording.json');
  const r = mergeRecordings({ sources: [a, b], targetRoot: 'D:\\tmp\\Lumen', outFile: out });
  assert.deepStrictEqual(r, { runs: 2, completes: 1 });
  const rec = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.strictEqual(rec.runs.dup.length, 2);
  assert.strictEqual(rec.runs.dup[1].events[0].n, 2);
}));
