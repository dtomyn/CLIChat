const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
// A data folder without the Lumen narrator, so Automatic means Windows speech here even where the narrator is downloaded.
process.env.LUMEN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-voice-data-'));
const voice = require('../tools/briefing/voice');
const wav = require('../tools/briefing/wav');

const win = { skip: process.platform !== 'win32' };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-voice-'));

test('launch uses the Windows PowerShell env', () => {
  const src = fs.readFileSync(path.join(__dirname, '../tools/briefing/voice.js'), 'utf8');
  assert.equal((src.match(/\bspawn\(\s*'powershell\.exe'/g) || []).length, 1);
  assert.equal((src.match(/\benv: windowsPowerShellEnv\(\)/g) || []).length, 1);
  const guard = fs.readFileSync(path.join(__dirname, 'windows-powershell.test.js'), 'utf8');
  assert.match(guard, /tools\/briefing/); // the every-launch check scans this folder
});

test('textWithQuotesSurvives', win, async () => {
  const dir = tmp();
  try {
    const text = 'Owner\'s "go/no-go" $5k';
    assert.ok(!voice.speechScript().includes('go/no-go'));
    assert.ok(!voice.speechScript().includes('5k'));
    const out = path.join(dir, 'a.wav');
    const accent = path.join(dir, 'b.wav');
    const r = await voice.synthesise([{ text, out }, { text: 'Le projet est en retard \u2019 \u00e9t\u00e9 \u201cd\u00e9j\u00e0\u201d', out: accent }], { fallback: 'throw' });
    assert.equal(r.warning, undefined);
    assert.ok(r.files[0].seconds > 0.5, `seconds ${r.files[0].seconds}`);
    assert.ok(wav.duration(fs.readFileSync(accent)) > 0.5);
    const head = fs.readFileSync(out);
    assert.equal(head.readUInt32LE(24), 48000);
    assert.equal(head.readUInt16LE(34), 16);
    assert.equal(head.readUInt16LE(22), 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('noSpeechFallsBack', async () => {
  const dir = tmp();
  try {
    const jobs = [{ text: 'One', out: path.join(dir, '01.wav') }, { text: 'Two', out: path.join(dir, '02.wav') }];
    const r = await voice.synthesise(jobs, { voice: 'No Such Voice' });
    assert.deepEqual(r.files.map((f) => f.seconds), [6, 6]);
    assert.match(r.warning, /Windows speech isn't available|No Such Voice/);
    assert.ok(fs.existsSync(jobs[1].out));
    await assert.rejects(voice.synthesise(jobs, { voice: 'No Such Voice', fallback: 'throw' }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('listVoices returns at least one voice', win, async () => {
  const v = await voice.listVoices();
  assert.ok(v.length >= 1);
  assert.ok(v[0].name && v[0].culture);
});

test('output folders that do not exist yet are created, whatever their name', win, async () => {
  const dir = tmp();
  try {
    const out = path.join(dir, "Owner's dossier \u00e9", 'audio', '01.wav');
    const r = await voice.synthesise([{ text: 'Hello there.', out }], { fallback: 'throw' });
    assert.equal(r.warning, undefined);
    assert.ok(r.files[0].seconds > 0.5 && r.files[0].seconds !== 6);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
