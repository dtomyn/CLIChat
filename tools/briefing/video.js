'use strict';
// Making an MP4 of a briefing deck with PowerPoint itself (plan 30, D2, D5): Presentation.CreateVideo through COM,
// the way tools/project.js drives Microsoft Project. It takes minutes, so it runs asynchronously and reports progress.
// The person may have their own decks open: the deck is opened read-only and without a window, only that presentation
// is closed, and PowerPoint is quit only when this script started it. No slide show is ever started.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { windowsPowerShellEnv } = require('../../lib/windows-powershell');
const { psq } = require('../project');

const TIME_LIMIT_MS = 20 * 60 * 1000;
let found = null;

/** Is PowerPoint installed (registered for automation)? Checked once. LUMEN_NO_POWERPOINT=1 says no (tests). */
function hasPowerPoint() {
  if (process.env.LUMEN_NO_POWERPOINT === '1') return false;
  if (process.platform !== 'win32') return false;
  if (found === null) {
    try { execFileSync('reg', ['query', 'HKCR\\PowerPoint.Application'], { stdio: 'ignore', windowsHide: true, timeout: 10000 }); found = true; } catch { found = false; }
  }
  return found;
}

/**
 * The PowerShell that makes the MP4. It prints one JSON line per check, {"status":1|2|3|4}: 1 in progress, 3 done,
 * 4 failed (PpMediaTaskStatus). height/fps/quality: 1080 p, 30 frames a second, quality 85.
 */
function videoScript(pptx, mp4, { height = 1080, fps = 30, quality = 85 } = {}) {
  return [
    "$ErrorActionPreference = 'Stop'",
    '$app = New-Object -ComObject PowerPoint.Application',
    '$before = $app.Presentations.Count', // the person's own decks: leave them be
    '$p = $null',
    '$exit = 0',
    'try {',
    `  $p = $app.Presentations.Open(${psq(path.resolve(pptx))}, $true, $false, $false)`,
    `  $p.CreateVideo(${psq(path.resolve(mp4))}, $true, 5, ${Math.round(height)}, ${Math.round(fps)}, ${Math.round(quality)})`,
    '  while ($true) {',
    '    Start-Sleep -Seconds 2',
    '    $s = [int]$p.CreateVideoStatus',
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
    '  if ($before -eq 0) { try { $app.Quit() } catch {} }', // only when we started PowerPoint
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

/** Make `<deck>.mp4` next to the deck with PowerPoint. onProgress({ state, percent? }) is called for each status line. */
function makeVideo(pptx, { onProgress, height, fps, quality } = {}) {
  const mp4 = path.join(path.dirname(path.resolve(pptx)), `${path.basename(pptx, path.extname(pptx))}.mp4`);
  return new Promise((resolve, reject) => {
    if (!hasPowerPoint()) return reject(new Error('PowerPoint is needed to make a video.'));
    const script = videoScript(pptx, mp4, { height, fps, quality });
    const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
    const child = spawn('powershell.exe', args, { windowsHide: true, env: windowsPowerShellEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', stderr = '', last = null, done = false;
    const finish = (err, value) => { if (done) return; done = true; clearTimeout(timer); err ? reject(err) : resolve(value); };
    const timer = setTimeout(() => { try { child.kill(); } catch {} finish(new Error('Making the video took too long and was stopped.')); }, TIME_LIMIT_MS);
    const line = (l) => { const s = parseStatusLine(l); if (s) { last = s; try { onProgress && onProgress(s); } catch {} } };
    child.stdout.on('data', (d) => { buf += d.toString('utf8'); const parts = buf.split(/\r?\n/); buf = parts.pop(); parts.forEach(line); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', finish);
    child.on('close', (code) => {
      if (buf) line(buf);
      if (code === 0 && last && last.state === 'done' && fs.existsSync(mp4)) return finish(null, { mp4 });
      finish(new Error(`PowerPoint could not make the video.${stderr.trim() ? ` ${stderr.trim().split(/\r?\n/)[0]}` : ''}`));
    });
  });
}

module.exports = { hasPowerPoint, videoScript, makeVideo, parseStatusLine };
