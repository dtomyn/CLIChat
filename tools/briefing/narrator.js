'use strict';
// The Lumen narrator: the voice of the Lumen overview films (Kokoro 82M, voice "af_heart", speed 1, American English,
// as film/make_video.py and film/kokoro_tts.py use it), run in Node by kokoro-js. The voice file (af_heart.bin) comes
// with kokoro-js; the model (about 326 MB) is downloaded once, when the person asks for it in Settings, into
// <data>/voices/kokoro-82m/, from a pinned revision on Hugging Face and checked against its SHA-256 before it is used.
// English only: French briefings keep a French Windows voice.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const wav = require('./wav');

const NAME = 'Lumen narrator';
const VOICE = 'af_heart';
const SPEED = 1;
const REPO = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const REVISION = '1939ad2a8e416c0acfeecc08a694d14ef25f2231';
const FILES = [
  { path: 'config.json', size: 44, sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f' },
  { path: 'tokenizer.json', size: 3497, sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34' },
  { path: 'tokenizer_config.json', size: 113, sha256: 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20' },
  { path: 'onnx/model.onnx', size: 325532232, sha256: '8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb' },
];
const TOTAL = FILES.reduce((t, f) => t + f.size, 0);
const FOLDER = 'kokoro-82m';
const urlOf = (f) => `https://huggingface.co/${REPO}/resolve/${REVISION}/${f.path}`;

/** Lumen's data folder, as the store and the office tools find it. */
const dataDir = () => process.env.LUMEN_DATA || path.join(__dirname, '..', '..', 'data');
const modelDir = (data = dataDir()) => path.join(data, 'voices', FOLDER);

/** True when every model file is in place with the expected size (the hash was checked when it was downloaded). */
function installed(data = dataDir()) {
  const dir = modelDir(data);
  return FILES.every((f) => { try { return fs.statSync(path.join(dir, f.path)).size === f.size; } catch { return false; } });
}

const IDLE_MS = 60000; // a download that receives nothing for this long is stopped, so Settings can offer Try again

/** SHA-256 of a file on disk. */
function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });
}

/** One file with fetch, stopped when nothing arrives for idleMs. onBytes(bytes so far). */
async function fetchFile(url, out, { fetchImpl, idleMs, onBytes }) {
  const ctl = new AbortController();
  let timer;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(new Error('the download stopped receiving data')), idleMs); };
  arm();
  const fd = fs.openSync(out, 'w');
  try {
    const res = await fetchImpl(url, { signal: ctl.signal });
    if (!res || !res.ok || !res.body) throw new Error(`HTTP ${res ? res.status : 'no response'}`);
    let size = 0;
    for await (const chunk of res.body) {
      if (ctl.signal.aborted) throw ctl.signal.reason;
      arm();
      const buf = Buffer.from(chunk);
      fs.writeSync(fd, buf);
      size += buf.length;
      onBytes(size);
    }
    if (ctl.signal.aborted) throw ctl.signal.reason;
  } finally { clearTimeout(timer); fs.closeSync(fd); }
}

// Windows' own downloader, which goes through the system proxy with the person's sign-in (Node's fetch ignores both),
// for networks where fetch can't reach Hugging Face. The address and file travel on stdin as JSON.
const PROXY_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$ms = New-Object IO.MemoryStream; [Console]::OpenStandardInput().CopyTo($ms); $req = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json',
  '[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12',
  '$wc = New-Object Net.WebClient',
  '$wc.Proxy = [Net.WebRequest]::GetSystemWebProxy()',
  '$wc.Proxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials',
  '$wc.DownloadFile([string]$req.url, [string]$req.out)',
].join('\n');

/** One file through the Windows system proxy; progress from the file's size, stopped when it stops growing for idleMs. */
function systemProxyFile(url, out, { idleMs, onBytes }) {
  const { spawn } = require('node:child_process');
  const { windowsPowerShellEnv } = require('../../lib/windows-powershell');
  return new Promise((resolve, reject) => {
    const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PROXY_SCRIPT, 'utf16le').toString('base64')];
    const child = spawn('powershell.exe', args, { windowsHide: true, env: windowsPowerShellEnv(), stdio: ['pipe', 'ignore', 'pipe'] });
    let last = -1, since = Date.now(), done = false, stderr = '';
    const finish = (err) => { if (done) return; done = true; clearInterval(poll); err ? reject(err) : resolve(); };
    const poll = setInterval(() => {
      let size = 0;
      try { size = fs.statSync(out).size; } catch {}
      if (size !== last) { last = size; since = Date.now(); onBytes(size); } else if (Date.now() - since > idleMs) {
        try { child.kill(); } catch {}
        finish(new Error('the download stopped receiving data'));
      }
    }, 500);
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', finish);
    child.on('close', (code) => finish(code === 0 ? null : new Error(`Windows download failed (${code}): ${stderr.trim().slice(0, 300)}`)));
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.from(JSON.stringify({ url, out: path.resolve(out) }), 'utf8'));
  });
}

/**
 * Download the model into <data>/voices/kokoro-82m. Files go to a ".download" folder first, and that folder takes the
 * model's place only when every file has the expected size and SHA-256, so a stopped download never looks installed.
 * Each file comes with fetch; when that fails (no connection, a proxy, a stall), on Windows it is tried once more through
 * the system proxy. onProgress({ bytes, total }) as it goes. fetchImpl and systemDownload stand in for both in tests.
 */
async function download(data = dataDir(), { onProgress = () => {}, fetchImpl = globalThis.fetch, idleMs = IDLE_MS,
  systemDownload = process.platform === 'win32' ? systemProxyFile : null } = {}) {
  const dir = modelDir(data);
  const part = `${dir}.download`;
  fs.rmSync(part, { recursive: true, force: true });
  let done = 0;
  try {
    for (const f of FILES) {
      const out = path.join(part, f.path);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const opts = { fetchImpl, idleMs, onBytes: (n) => onProgress({ bytes: done + Math.min(n, f.size), total: TOTAL }) };
      try { await fetchFile(urlOf(f), out, opts); } catch (e) {
        if (!systemDownload) throw new Error(`${f.path}: ${e?.message || e}`);
        try { await systemDownload(urlOf(f), out, opts); } catch (e2) { throw new Error(`${f.path}: ${e?.message || e}; then ${e2?.message || e2}`); }
      }
      if (fs.statSync(out).size !== f.size || (await hashFile(out)) !== f.sha256) throw new Error(`${f.path} didn't match the expected file`);
      done += f.size;
    }
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(part, dir);
  } catch (e) {
    fs.rmSync(part, { recursive: true, force: true });
    throw e;
  }
}

let engine = null; // { dir, tts: Promise<KokoroTTS> }: loaded once per process, the first time the narrator speaks

function load(dir) {
  if (engine && engine.dir === dir) return engine.tts;
  // Loaded here, not at the top: Lumen starts without the model libraries until a narrated briefing needs them.
  const { env } = require('@huggingface/transformers');
  env.allowRemoteModels = false; // never fetch at run time: only the downloaded, checked files are used
  env.allowLocalModels = true;
  env.localModelPath = path.dirname(dir);
  try { env.backends.onnx.logLevel = 'error'; } catch {}
  const { KokoroTTS } = require('kokoro-js');
  const tts = KokoroTTS.from_pretrained(path.basename(dir), { dtype: 'fp32', device: 'cpu' });
  engine = { dir, tts };
  tts.catch(() => { if (engine && engine.tts === tts) engine = null; });
  return tts;
}

// kokoro-js reads a bare four-digit number from 1100 up as a year ("1250" → "twelve fifty"). Written with a thousands
// comma it is read as a number, so every four-digit number gets one except a likely year (1900 to 2099, no $ or £).
function forNarrator(text) {
  return String(text).replace(/(?<![\d.,])([$£]?)(\d{4})(?![\d]|[.,]\d)/g, (m, cur, d) => ((!cur && +d >= 1900 && +d <= 2099) ? m : `${cur}${d[0]},${d.slice(1)}`));
}

const MAX_CHUNK = 240; // characters; kokoro-js cuts what it reads at 510 phonemes, and English runs about 1 to 2 per character

/** Pieces of `text` short enough to be read whole: sentences, then long ones at , ; : and then at spaces. */
function chunks(text, max = MAX_CHUNK) {
  const { TextSplitterStream } = require('kokoro-js');
  const splitter = new TextSplitterStream();
  splitter.push(text);
  const pack = (parts, sep) => {
    const out = [];
    for (const p of parts) {
      if (out.length && out[out.length - 1].length + sep.length + p.length <= max) out[out.length - 1] += sep + p;
      else out.push(p);
    }
    return out;
  };
  const out = [];
  for (const sentence of splitter) { // the sync iterator flushes what is left, so the last sentence is never lost
    if (sentence.length <= max) { out.push(sentence); continue; }
    for (const clause of pack(sentence.split(/(?<=[,;:])\s+/), ' ')) {
      if (clause.length <= max) out.push(clause);
      else out.push(...pack(clause.split(/\s+/), ' '));
    }
  }
  return out.filter((c) => c.trim());
}

/** Float samples for `text`, piece by piece (so nothing is cut short), joined. */
async function speak(tts, text) {
  const parts = [];
  let rate = 24000;
  for (const piece of chunks(forNarrator(text))) {
    const audio = await tts.generate(piece, { voice: VOICE, speed: SPEED });
    parts.push(audio.audio);
    rate = audio.sampling_rate || rate;
  }
  const n = parts.reduce((t, p) => t + p.length, 0);
  const all = new Float32Array(n);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return { samples: all, rate };
}

/**
 * Speak each job's text into its `out` WAV (16-bit mono at the model's 24 kHz, as the films use it). Throws when the
 * model isn't downloaded or can't run; the caller then uses Windows speech.
 */
async function synthesise(jobs, { data = dataDir() } = {}) {
  if (!installed(data)) throw new Error('The Lumen narrator voice isn\'t downloaded.');
  const tts = await load(modelDir(data));
  const files = [];
  for (const j of jobs) {
    const text = String(j.text ?? '').trim();
    const { samples, rate } = text ? await speak(tts, text) : { samples: new Float32Array(12000), rate: 24000 };
    fs.mkdirSync(path.dirname(path.resolve(j.out)), { recursive: true });
    const buf = wav.pcm16(samples, rate);
    fs.writeFileSync(j.out, buf);
    files.push({ out: j.out, seconds: wav.duration(buf) });
  }
  return { files, voice: NAME };
}

module.exports = { NAME, VOICE, REPO, REVISION, FILES, TOTAL, dataDir, modelDir, installed, download, synthesise, urlOf, forNarrator, chunks, PROXY_SCRIPT, systemProxyFile };
