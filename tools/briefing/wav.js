'use strict';
// Just enough WAV for a briefing: the length of a recording, and a silent one (plan 30).

/** Seconds of audio in a WAV file: the `data` chunk size over the fmt chunk's `byteRate`. Walks the chunks, so extra ones (LIST) are fine. */
function duration(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.toString('latin1', 0, 4) !== 'RIFF' || buffer.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('Not a WAV file.');
  }
  let byteRate = 0;
  let pos = 12;
  while (pos + 8 <= buffer.length) {
    const id = buffer.toString('latin1', pos, pos + 4);
    const size = buffer.readUInt32LE(pos + 4);
    if (id === 'fmt ') byteRate = buffer.readUInt32LE(pos + 8 + 16 - 8); // offset 28 of the file when fmt is first
    if (id === 'data') {
      if (!byteRate) throw new Error('WAV has no format chunk before its audio.');
      // A streamed file may say 0 or 0xFFFFFFFF for the size: use what is there.
      const bytes = size === 0 || size === 0xFFFFFFFF || pos + 8 + size > buffer.length ? buffer.length - pos - 8 : size;
      return bytes / byteRate;
    }
    pos += 8 + size + (size % 2);
  }
  throw new Error('WAV has no audio data.');
}

/** A silent 16-bit mono PCM WAV. */
function silence(seconds, { rate = 48000 } = {}) {
  const bytes = Math.round(seconds * rate) * 2;
  const b = Buffer.alloc(44 + bytes);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(36 + bytes, 4); b.write('WAVE', 8, 'latin1');
  b.write('fmt ', 12, 'latin1'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1'); b.writeUInt32LE(bytes, 40);
  return b;
}

/** A 16-bit mono PCM WAV from float samples in [-1, 1] (the narrator voice's output). */
function pcm16(samples, rate) {
  const n = samples.length;
  const b = silence(0, { rate });
  const out = Buffer.alloc(44 + n * 2);
  b.copy(out, 0, 0, 44);
  out.writeUInt32LE(36 + n * 2, 4);
  out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i] || 0));
    out.writeInt16LE(Math.round(v < 0 ? v * 0x8000 : v * 0x7fff), 44 + i * 2);
  }
  return out;
}

module.exports = { duration, silence, pcm16 };
