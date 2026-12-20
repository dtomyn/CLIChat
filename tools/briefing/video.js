'use strict';
// Making an MP4 of a briefing deck with PowerPoint itself (plan 30, D2, D5): Presentation.CreateVideo through COM,
// the way tools/project.js drives Microsoft Project. It takes minutes, so it runs asynchronously and reports progress.
// The person may have their own decks open: the deck is opened read-only and without a window, only that presentation
// is closed, and PowerPoint is quit only when this script started it. No slide show is ever started. The MP4 is written
// under a temporary name beside the deck and moved into place only when PowerPoint says it is done, so a failed or
// stopped encode never leaves a file that looks finished. lib/server/routes/briefings.js runs one video at a time.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process'); // used as childProcess.x so tests can stand in for PowerShell
const { windowsPowerShellEnv } = require('../../lib/windows-powershell');
const { psq } = require('../project');

const TIME_LIMIT_MS = 20 * 60 * 1000;
let found = null;

/** Is PowerPoint installed (registered for automation)? Checked once. LUMEN_NO_POWERPOINT=1 says no (tests). */
function hasPowerPoint() {
  if (process.env.LUMEN_NO_POWERPOINT === '1') return false;
  if (process.platform !== 'win32') return false;
  if (found === null) {
    try { childProcess.execFileSync('reg', ['query', 'HKCR\\PowerPoint.Application'], { stdio: 'ignore', windowsHide: true, timeout: 10000 }); found = true; } catch { found = false; }
  }
  return found;
}

/**
 * The PowerShell that makes the MP4 at `mp4` (makeVideo passes a temporary name). It prints one JSON line per check,
 * {"status":1|2|3|4}: 1 in progress, 3 done, 4 failed (PpMediaTaskStatus); a failed run deletes what it wrote.
 * height/fps/quality: 1080 p, 30 frames a second, quality 85. PowerPoint is quit only when it was not running before
 * (no presentations, not shown on screen) and nothing has been opened since.
 * The deck is copied to `copy` first and the copy is opened, so a deck the person has open themselves is never the one
 * we close. The script gives up by itself after 19 minutes (or 60 s of the encode never starting) so its cleanup runs.
 */
function videoScript(pptx, mp4, { height = 1080, fps = 30, quality = 85, copy } = {}) {
  copy = copy || path.join(os.tmpdir(), `lumen-video-${crypto.randomBytes(6).toString('hex')}.pptx`);
  return [
    "$ErrorActionPreference = 'Stop'",
    `$copy = ${psq(path.resolve(copy))}`,
    `Copy-Item -LiteralPath ${psq(path.resolve(pptx))} -Destination $copy -Force`,
    '$app = New-Object -ComObject PowerPoint.Application',
    '$before = $app.Presentations.Count', // the person's own decks: leave them be
    '$wasVisible = $true',
    'try { $wasVisible = [int]$app.Visible -ne 0 } catch {}', // a PowerPoint on screen with no deck open is the person's
    '$p = $null',
    '$exit = 0',
    '$deadline = (Get-Date).AddMinutes(19)',
    '$idle = 0',
    'try {',
    `  $p = $app.Presentations.Open($copy, $true, $false, $false)`,
    `  $p.CreateVideo(${psq(path.resolve(mp4))}, $true, 5, ${Math.round(height)}, ${Math.round(fps)}, ${Math.round(quality)})`,
    '  while ($true) {',
    '    Start-Sleep -Seconds 2',
    '    $s = 4',
    '    for ($n = 0; $n -lt 3; $n++) { try { $s = [int]$p.CreateVideoStatus; break } catch { Start-Sleep -Seconds 1 } }', // PowerPoint can be busy for a moment
    '    if ($s -eq 0) { $idle++ } else { $idle = 0 }',
    '    if ($idle -ge 30 -or (Get-Date) -gt $deadline) { $s = 4 }',
    '    Write-Output ("{`"status`":" + $s + "}")',
    '    if ($s -eq 3) { break }',
    '    if ($s -eq 4) { $exit = 1; break }',
    '  }',
    '} catch {',
    '  Write-Output "{`"status`":4}"',
    '  [Console]::Error.WriteLine($_.Exception.Message)',
    '  $exit = 1',
    '} finally {',
    '  if ($p -ne $null) { try { $p.Close() } catch {} }',
    '  if ($before -eq 0 -and -not $wasVisible -and $app.Presentations.Count -eq 0) { try { $app.Quit() } catch {} }', // only when we started PowerPoint and nobody has opened a deck since
    `  if ($exit -ne 0) { Remove-Item -LiteralPath ${psq(path.resolve(mp4))} -Force -ErrorAction SilentlyContinue }`,
    '  Remove-Item -LiteralPath $copy -Force -ErrorAction SilentlyContinue',
    '}',
    'exit $exit',
  ].join('\n');
}

/** One status line from the script: { state: 'running'|'done'|'failed', percent? }, or null when it isn't one. */
function parseStatusLine(line) {
  let o;
  try { o = JSON.parse(String(line).trim()); } catch { return null; }
  if (!o || typeof o !== 'object') return null;
  const state = { 0: 'running', 1: 'running', 2: 'running', 3: 'done', 4: 'failed' }[o.status];
  if (!state) return null;
  return typeof o.percent === 'number' ? { state, percent: o.percent } : { state };
}

/**
 * Make `<deck>.mp4` next to the deck with PowerPoint. onProgress({ state, percent? }) is called for each status line.
 * PowerPoint writes `<deck>.lumen-partial-<random>.mp4` in the same folder; it becomes `<deck>.mp4` only when done.
 */
function makeVideo(pptx, { onProgress, height, fps, quality } = {}) {
  const dir = path.dirname(path.resolve(pptx)), name = path.basename(pptx, path.extname(pptx));
  const mp4 = path.join(dir, `${name}.mp4`);
  return new Promise((resolve, reject) => {
    if (!module.exports.hasPowerPoint()) return reject(new Error('PowerPoint is needed to make a video.'));
    const id = crypto.randomBytes(6).toString('hex');
    const copy = path.join(os.tmpdir(), `lumen-video-${id}.pptx`);
    const partial = path.join(dir, `${name}.lumen-partial-${id}.mp4`);
    const script = videoScript(pptx, partial, { height, fps, quality, copy });
    const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
    const child = childProcess.spawn('powershell.exe', args, { windowsHide: true, env: windowsPowerShellEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', stderr = '', last = null, done = false;
    const finish = (err, value) => {
      if (done) return;
      done = true; clearTimeout(timer);
      for (const f of [copy, partial]) { try { fs.rmSync(f, { force: true }); } catch {} } // the partial is gone once moved into place
      err ? reject(err) : resolve(value);
    };
    const timer = setTimeout(() => { try { child.kill(); } catch {} finish(new Error('Making the video took too long and was stopped.')); }, TIME_LIMIT_MS);
    const line = (l) => { const s = parseStatusLine(l); if (s) { last = s; try { onProgress && onProgress(s); } catch {} } };
    child.stdout.on('data', (d) => { buf += d.toString('utf8'); const parts = buf.split(/\r?\n/); buf = parts.pop(); parts.forEach(line); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', finish);
    child.on('close', (code) => {
      if (buf) line(buf);
      if (code === 0 && last && last.state === 'done' && fs.existsSync(partial)) {
        try { fs.renameSync(partial, mp4); return finish(null, { mp4 }); } catch (e) { return finish(new Error(`The finished video could not be saved as ${path.basename(mp4)}. ${e.message}`)); }
      }
      finish(new Error(`PowerPoint could not make the video.${stderr.trim() ? ` ${stderr.trim().split(/\r?\n/)[0]}` : ''}`));
    });
  });
}

module.exports = { hasPowerPoint, videoScript, makeVideo, parseStatusLine };
