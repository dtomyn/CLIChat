'use strict';
// Text of a PDF, line by line with its page, for the program map (Mozilla's PDF.js, pdfjs-dist). A line in a larger
// font than the body text is a heading; heading levels follow font size, largest first. PDF.js is an ES module and
// needs Node.js 22.13 or later, so it is loaded only when a PDF is read: on an older Node the PDF is reported as
// unreadable and everything else works.

const fs = require('fs');
const path = require('path');

let pdfjs = null;
async function load() {
  if (!pdfjs) {
    try { pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); } catch (e) {
      throw new Error(`Reading PDFs needs Node.js 22.13 or later (this is ${process.version}).`);
    }
  }
  return pdfjs;
}

const HEADING_RATIO = 1.15; // a line at least this much larger than the body text is a heading
const MAX_HEADING = 150; // characters; a longer line in a large font is a banner or a pull quote, not a heading

/** Lines of the PDF at `file`: [{ page, text, size }] in reading order, blank lines left out. */
async function readLines(file) {
  const lib = await load();
  const data = new Uint8Array(fs.readFileSync(file));
  let doc;
  try {
    doc = await lib.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw new Error(`"${path.basename(file)}" is protected by a password, so it can't be read.`);
    throw new Error(`"${path.basename(file)}" could not be read as a PDF (${(e && e.message) || e}).`);
  }
  const out = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const { items } = await page.getTextContent();
      let line = null; // { text, size, y, end }
      const flush = () => { if (line && line.text.trim()) out.push({ page: p, text: line.text.replace(/\s+/g, ' ').trim(), size: line.size }); line = null; };
      for (const it of items) {
        if (typeof it.str !== 'string') continue; // a marked-content marker
        const [a, b, , , x, y] = it.transform;
        const size = Math.round(Math.hypot(a, b) * 10) / 10 || it.height || 0;
        if (line && it.str && Math.abs(y - line.y) > Math.max(size, line.size) * 0.5) flush();
        if (!line) line = { text: '', size: 0, y, end: x };
        if (it.str) {
          const gap = x - line.end;
          if (line.text && !/\s$/.test(line.text) && !/^\s/.test(it.str) && gap > size * 0.15) line.text += ' ';
          line.text += it.str;
          if (it.str.trim()) line.size = Math.max(line.size, size);
          line.end = x + (it.width || 0);
        }
        if (it.hasEOL) flush();
      }
      flush();
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return out;
}

/**
 * The PDF's lines with their headings marked: [{ page, text, level }], level 0 for body text and 1 to 6 for a
 * heading (the largest heading size 1, the next 2, …). Throws when the PDF has no text at all (a scanned image): there
 * is nothing to map, and the person should know.
 */
async function pdfLines(file) {
  const lines = await readLines(file);
  if (!lines.length) throw new Error(`"${path.basename(file)}" has no text to read. It may be a scanned image; a PDF saved from Word or another editor can be read.`);
  // The body size: the font size with the most characters.
  const chars = new Map();
  for (const l of lines) chars.set(l.size, (chars.get(l.size) || 0) + l.text.length);
  const body = [...chars].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0][0];
  const isHeading = (l) => l.size >= body * HEADING_RATIO && l.text.length <= MAX_HEADING;
  const sizes = [...new Set(lines.filter(isHeading).map((l) => l.size))].sort((x, y) => y - x);
  return lines.map((l) => ({ page: l.page, text: l.text, level: isHeading(l) ? Math.min(sizes.indexOf(l.size) + 1, 6) : 0 }));
}

module.exports = { pdfLines, readLines };
