'use strict';
// Narration: the Lumen narrator, the films' voice (narrator.js), once it is downloaded or when it is chosen; otherwise
// Windows speech (System.Speech), one PowerShell process for all slides (plan 30, D1).
// The text to speak travels on stdin as UTF-8 JSON; the script text itself never holds user text.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { windowsPowerShellEnv } = require('../../lib/windows-powershell');
const wav = require('./wav');
const narrator = require('./narrator');

const TIME_LIMIT_MS = 120000;
const SILENT_SECONDS = 6;
const NO_SPEECH = "Windows speech isn't available on this computer, so the briefing was saved as a deck without narration.";

// Both scripts read stdin as raw UTF-8 bytes, so accented text and curly quotes survive whatever the console code page is.
const READ_STDIN = "$ms = New-Object IO.MemoryStream; [Console]::OpenStandardInput().CopyTo($ms); $req = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json;";

/** PowerShell that speaks the jobs read from stdin ({ voice, rate, jobs: [{ text, out }] }) and prints one JSON line:
 *  {"ok":true,"voice":name} or {"ok":false,"error":"nospeech"|"novoice","voice":name}. */
function speechScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    READ_STDIN,
    "try { Add-Type -AssemblyName System.Speech } catch { Write-Output '{\"ok\":false,\"error\":\"nospeech\"}'; exit 0 }",
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '$names = @($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name })',
    "if ($names.Count -eq 0) { Write-Output '{\"ok\":false,\"error\":\"nospeech\"}'; exit 0 }",
    '$want = $req.voice',
    "if (-not $want) { $want = $names | Where-Object { $_ -like 'Microsoft Mark*' } | Select-Object -First 1 }",
    "if (-not $want) { $want = @($s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'en-*' } | ForEach-Object { $_.VoiceInfo.Name })[0] }",
    "if (-not $want) { $want = $names[0] }",
    "if ($names -notcontains $want) { Write-Output (@{ ok = $false; error = 'novoice'; voice = [string]$want } | ConvertTo-Json -Compress); exit 0 }",
    '$s.SelectVoice($want)',
    '$s.Rate = [int]$req.rate',
    '$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)',
    'foreach ($j in $req.jobs) { $s.SetOutputToWaveFile([string]$j.out, $fmt); $s.Speak([string]$j.text); $s.SetOutputToNull() }',
    '$s.Dispose()',
    "Write-Output (@{ ok = $true; voice = $want } | ConvertTo-Json -Compress)",
  ].join('\n');
}

const listScript = () => [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Speech',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$v = @($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { @{ name = $_.VoiceInfo.Name; culture = $_.VoiceInfo.Culture.Name; gender = [string]$_.VoiceInfo.Gender } })',
  'ConvertTo-Json -InputObject $v -Compress',
].join('\n');

/** Run PowerShell with `script` and `input` on stdin; resolves { code, stdout, stderr }. Never blocks the server. */
function runPowerShell(script, input) {
  return new Promise((resolve, reject) => {
    const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
    const child = spawn('powershell.exe', args, { windowsHide: true, env: windowsPowerShellEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', done = false;
    const timer = setTimeout(() => { if (!done) { try { child.kill(); } catch {} finish(new Error('timeout')); } }, TIME_LIMIT_MS);
    const finish = (err, value) => { if (done) return; done = true; clearTimeout(timer); err ? reject(err) : resolve(value); };
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', finish);
    child.on('close', (code) => finish(null, { code, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(input == null ? '' : Buffer.from(input, 'utf8'));
  });
}

/** Installed voices: [{ name, culture, gender }]. Empty when speech isn't available. */
async function listVoices() {
  if (process.platform !== 'win32') return [];
  try {
    const r = await runPowerShell(listScript(), '');
    if (r.code !== 0) return [];
    const parsed = JSON.parse(r.stdout.trim() || '[]');
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch { return []; }
}

/**
 * Speak each job's text into its `out` WAV (48 kHz, 16-bit, mono).
 * Voice: the named one; "Lumen narrator" for the films' voice (tools/briefing/narrator.js); with none given, the Lumen
 * narrator once it is downloaded, else "Microsoft Mark" if installed, else the first English voice, else the first voice.
 * data: Lumen's data folder, where the narrator's model is (default LUMEN_DATA, else data/ beside Lumen).
 * For French briefings the caller passes a French voice name (see listVoices).
 * fallback 'silence': when speech can't run or the voice is missing, write 6-second silent WAVs and return a warning.
 * fallback 'throw': throw instead.
 */
async function synthesise(jobs, { voice = null, rate = 0, fallback = 'silence', data } = {}) {
  // The Lumen narrator (the films' voice) when it is chosen, or for Automatic once it is downloaded. If it can't run,
  // Windows speech reads the briefing instead (Automatic when the narrator was chosen).
  if (voice === narrator.NAME || (!voice && narrator.installed(data))) {
    try { return await narrator.synthesise(jobs, { data }); } catch (e) {
      console.error(`The Lumen narrator couldn't read the briefing, so Windows speech is used: ${e?.message || e}`);
    }
    if (voice === narrator.NAME) voice = null;
  }
  let failure = null;
  if (process.platform !== 'win32') failure = NO_SPEECH;
  else {
    try {
      for (const j of jobs) fs.mkdirSync(path.dirname(path.resolve(j.out)), { recursive: true });
      const r = await runPowerShell(speechScript(), JSON.stringify({ voice: voice || null, rate, jobs: jobs.map((j) => ({ text: j.text, out: path.resolve(j.out) })) }));
      const line = r.stdout.trim().split(/\r?\n/).filter(Boolean).pop() || '';
      let res = null;
      try { res = JSON.parse(line); } catch {}
      if (r.code === 0 && res && res.ok) {
        const files = jobs.map((j) => ({ out: j.out, seconds: wav.duration(fs.readFileSync(j.out)) }));
        return { files, voice: res.voice || voice || null };
      }
      failure = res && res.error === 'novoice'
        ? `The voice "${res.voice}" isn't installed on this computer, so the briefing was saved as a deck without narration.`
        : NO_SPEECH;
    } catch { failure = NO_SPEECH; }
  }
  if (fallback === 'throw') throw new Error(failure);
  const files = jobs.map((j) => {
    fs.mkdirSync(path.dirname(path.resolve(j.out)), { recursive: true });
    fs.writeFileSync(j.out, wav.silence(SILENT_SECONDS));
    return { out: j.out, seconds: SILENT_SECONDS };
  });
  return { files, warning: failure };
}

module.exports = { listVoices, synthesise, speechScript, NO_SPEECH };
