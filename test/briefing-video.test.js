const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { videoScript, makeVideo, parseStatusLine, hasPowerPoint } = require('../tools/briefing/video');
const { toNarratedPptx } = require('../tools/briefing/deck');
const wav = require('../tools/briefing/wav');

test('script quotes paths', () => {
  const s = videoScript("C:\\Team's\\a.pptx", 'C:\\out.mp4');
  assert.ok(s.includes("'C:\\Team''s\\a.pptx'"));
  assert.ok(s.includes('CreateVideo('));
  assert.match(s, /Open\([^)]*\$true, \$false, \$false\)/); // read-only, untitled off, no window
  assert.match(s, /1080, 30, 85\)/);
});

test('doesNotQuitOpenPowerPoint', () => {
  const s = videoScript('C:\\a.pptx', 'C:\\a.mp4');
  const count = s.indexOf('$before = $app.Presentations.Count');
  assert.ok(count >= 0 && count < s.indexOf('.Open('), 'the count is captured before Open');
  assert.equal((s.match(/\.Quit\(\)/g) || []).length, 1);
  assert.match(s, /if \(\$before -eq 0 -and \$app\.Presentations\.Count -eq 0\) \{[^}]*\$app\.Quit\(\)/); // and again at quit time
  assert.match(s, /\$p\.Close\(\)/); // only the deck we opened
  assert.ok(!/SlideShow/i.test(s), 'never starts a slide show');
});

test('opens a copy, never the source deck', () => {
  const s = videoScript('C:\\Decks\\a.pptx', 'C:\\out.mp4', { copy: 'C:\\Temp\\copy.pptx' });
  assert.match(s, /\$copy = 'C:\\Temp\\copy\.pptx'/);
  assert.ok(s.includes("Copy-Item -LiteralPath 'C:\\Decks\\a.pptx' -Destination $copy"));
  assert.match(s, /Open\(\$copy, /);
  assert.ok(!/Open\('/.test(s), 'the source path is never opened');
  assert.match(s, /Remove-Item -LiteralPath \$copy/);
});

test('gives up by itself', () => {
  const s = videoScript('C:\\a.pptx', 'C:\\a.mp4');
  assert.match(s, /AddMinutes\(19\)/);
  assert.match(s, /\$idle -ge 30/);
});

test('parses status', () => {
  assert.deepEqual(parseStatusLine('{"status":1,"percent":40}'), { state: 'running', percent: 40 });
  assert.deepEqual(parseStatusLine('{"status":3}'), { state: 'done' });
  assert.deepEqual(parseStatusLine('{"status":4}'), { state: 'failed' });
  assert.equal(parseStatusLine('garbage'), null);
  assert.equal(parseStatusLine('{"status":9}'), null);
  assert.equal(parseStatusLine(''), null);
});

test('makes a video', { timeout: 20 * 60 * 1000, skip: !(process.env.LUMEN_TEST_POWERPOINT === '1' && hasPowerPoint()) }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-video-'));
  try {
    fs.mkdirSync(path.join(dir, 'audio'));
    fs.writeFileSync(path.join(dir, 'audio', '01.wav'), wav.silence(2));
    const briefing = { slides: [{ id: 'title', title: 'Briefing', bullets: [{ text: 'Week 1' }], say: 'Hello.', seconds: 2, audio: 'audio/01.wav' }] };
    const deck = path.join(dir, 'a.pptx');
    fs.writeFileSync(deck, await toNarratedPptx(briefing, { audioDir: path.join(dir, 'audio'), title: 'a' }));
    const seen = [];
    const { mp4 } = await makeVideo(deck, { onProgress: (s) => seen.push(s.state) });
    assert.ok(fs.statSync(mp4).size > 100 * 1024, 'the MP4 is over 100 KB');
    assert.equal(seen[seen.length - 1], 'done');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
