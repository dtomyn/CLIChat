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
  assert.match(s, /if \(\$before -eq 0 [^{]*\$app\.Presentations\.Count -eq 0\) \{[^}]*\$app\.Quit\(\)/); // and again at quit time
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

// ------------------------------------------------------------------ final review fixes (plan 30)
test('quits PowerPoint only when it was not running, not shown, and has nothing open', () => {
  const s = videoScript('C:\\a.pptx', 'C:\\a.mp4');
  const visible = s.indexOf('$wasVisible');
  assert.ok(visible >= 0 && visible < s.indexOf('.Open('), 'whether PowerPoint was shown is read before Open');
  assert.match(s, /if \(\$before -eq 0 -and -not \$wasVisible -and \$app\.Presentations\.Count -eq 0\) \{[^}]*\$app\.Quit\(\)/);
});

test('a failed encode removes its unfinished MP4', () => {
  const s = videoScript('C:\\a.pptx', 'C:\\Decks\\a.lumen-partial.mp4');
  assert.match(s, /if \(\$exit -ne 0\) \{[^}]*Remove-Item -LiteralPath 'C:\\Decks\\a\.lumen-partial\.mp4'/);
});

// makeVideo with PowerShell stood in for: the MP4 is written under a temporary name beside the deck and moved into place
// only when PowerPoint says it is done, so a killed or failed encode never leaves a file that looks finished.
function fakePowerShell(outcome) {
  const cp = require('node:child_process');
  const video = require('../tools/briefing/video');
  const real = { spawn: cp.spawn, has: video.hasPowerPoint, env: process.env.LUMEN_NO_POWERPOINT };
  const seen = [];
  video.hasPowerPoint = () => true;
  process.env.LUMEN_NO_POWERPOINT = '1'; // should the stand-in ever be bypassed, the real check says no: PowerPoint never starts
  cp.spawn = (cmd, args) => {
    const { EventEmitter } = require('node:events');
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {};
    const script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
    const target = /CreateVideo\('((?:[^']|'')+)'/.exec(script)[1].replace(/''/g, "'");
    seen.push(target);
    setImmediate(() => {
      fs.writeFileSync(target, 'partial video');
      child.stdout.emit('data', Buffer.from(`{"status":${outcome === 'done' ? 3 : 4}}\n`));
      child.emit('close', outcome === 'done' ? 0 : 1);
    });
    return child;
  };
  return {
    seen,
    restore: () => {
      cp.spawn = real.spawn; video.hasPowerPoint = real.has;
      if (real.env === undefined) delete process.env.LUMEN_NO_POWERPOINT; else process.env.LUMEN_NO_POWERPOINT = real.env;
    },
  };
}

test('the MP4 is moved into place only when it is finished', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-video-partial-'));
  const deck = path.join(dir, 'a.pptx');
  fs.writeFileSync(deck, 'deck');
  const ps = fakePowerShell('done');
  try {
    const { mp4 } = await makeVideo(deck);
    assert.equal(mp4, path.join(dir, 'a.mp4'));
    assert.equal(path.dirname(ps.seen[0]), dir, 'the unfinished file is beside the deck');
    assert.notEqual(ps.seen[0], mp4);
    assert.match(ps.seen[0], /\.mp4$/i);
    assert.equal(fs.readFileSync(mp4, 'utf8'), 'partial video');
    assert.deepEqual(fs.readdirSync(dir).sort(), ['a.mp4', 'a.pptx']);
  } finally { ps.restore(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a failed encode leaves no MP4 that looks finished', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-video-partial-'));
  const deck = path.join(dir, 'a.pptx');
  fs.writeFileSync(deck, 'deck');
  const ps = fakePowerShell('failed');
  try {
    await assert.rejects(makeVideo(deck));
    assert.deepEqual(fs.readdirSync(dir), ['a.pptx']);
  } finally { ps.restore(); fs.rmSync(dir, { recursive: true, force: true }); }
});
