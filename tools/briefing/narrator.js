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

/**
 * Download the model into <data>/voices/kokoro-82m. Files go to a ".download" folder first, and that folder takes the
 * model's place only when every file has the expected size and SHA-256, so a stopped download never looks installed.
 * onProgress({ bytes, total }) as it goes. fetchImpl stands in for fetch in tests.
 */
async function download(data = dataDir(), { onProgress = () => {}, fetchImpl = globalThis.fetch } = {}) {
  const dir = modelDir(data);
  const part = `${dir}.download`;
  fs.rmSync(part, { recursive: true, force: true });
  let done = 0;
  try {
    for (const f of FILES) {
      const res = await fetchImpl(urlOf(f));
      if (!res || !res.ok || !res.body) throw new Error(`HTTP ${res ? res.status : 'no response'} for ${f.path}`);
      const out = path.join(part, f.path);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const hash = crypto.createHash('sha256');
      const fd = fs.openSync(out, 'w');
      let size = 0;
      try {
        for await (const chunk of res.body) {
          const buf = Buffer.from(chunk);
          hash.update(buf);
          fs.writeSync(fd, buf);
          size += buf.length;
          onProgress({ bytes: done + size, total: TOTAL });
        }
      } finally { fs.closeSync(fd); }
      if (size !== f.size || hash.digest('hex') !== f.sha256) throw new Error(`${f.path} didn't match the expected file`);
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

/** Float samples for `text`, sentence by sentence (kokoro-js splits it, so a long line isn't cut short), joined. */
async function speak(tts, text) {
  const { TextSplitterStream } = require('kokoro-js');
  // A closed splitter: given a plain string, kokoro-js 1.2.1's stream() never closes its own and waits forever.
  const sentences = new TextSplitterStream();
  sentences.push(text);
  sentences.close();
  const parts = [];
  let rate = 24000;
  for await (const { audio } of tts.stream(sentences, { voice: VOICE, speed: SPEED })) {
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

module.exports = { NAME, VOICE, REPO, REVISION, FILES, TOTAL, dataDir, modelDir, installed, download, synthesise, urlOf };
