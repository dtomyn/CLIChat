'use strict';
// Text of a PDF, line by line with its page, for the program map (Mozilla's PDF.js, pdfjs-dist). A line in a larger
// font than the body text is a heading; heading levels follow font size, largest first. Running headers and footers
// (the same text at the same place on most pages, and page numbers) are left out, so they neither count as a
// section's text nor as links. PDF.js is an ES module and needs Node.js 22.13 or later, so it is loaded only when a PDF
// is read: on an older Node the PDF is reported as unreadable and everything else works.
//
// PDF.js runs on the server's own thread in Node, so the reader waits a turn after each page: a long PDF then takes as
// long as before, but chats and pages keep answering meanwhile.

const fs = require('fs');
const path = require('path');

const NEEDS = [22, 13];
const newEnough = () => { const [maj, min] = process.versions.node.split('.').map(Number); return maj > NEEDS[0] || (maj === NEEDS[0] && min >= NEEDS[1]); };

let pdfjs = null;
async function load() {
  if (!pdfjs) {
    if (!newEnough()) throw new Error(`Reading PDFs needs Node.js ${NEEDS.join('.')} or later (this is ${process.version}).`);
    try { pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); } catch (e) {
      throw new Error(`The PDF reader could not be loaded (${(e && e.message) || e}). Reinstalling Lumen's packages (npm install) may fix it.`);
    }
  }
  return pdfjs;
}

// A line at least this much larger than the body text is a heading. Word's own styles are 11 pt body, 12 pt Heading 3,
// 13 pt Heading 2 and 16 pt Heading 1, so the step has to be small enough to see Heading 3 (12/11 = 1.09).
const HEADING_RATIO = 1.08;
const MAX_HEADING = 150; // characters; a longer line in a large font is a banner or a pull quote, not a heading
const PAGE_NUMBER = /^(page\s*)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?$/i; // "7", "Page 7", "Page 7 of 12", "7 / 12"
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

/** Lines of the PDF at `file`: [{ page, text, size, y }] in reading order, blank lines left out. */
async function readLines(file) {
  const lib = await load();
  const data = new Uint8Array(fs.readFileSync(file));
  const task = lib.getDocument({ data, disableFontFace: true, useSystemFonts: false, verbosity: 0 }); // closing the task closes the document
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    await task.destroy();
    if (e && e.name === 'PasswordException') throw new Error(`"${path.basename(file)}" is protected by a password, so it can't be read.`);
    throw new Error(`"${path.basename(file)}" could not be read as a PDF (${(e && e.message) || e}).`);
  }
  const out = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const { items } = await page.getTextContent();
      let line = null; // { text, size, y, end }
      const flush = () => { if (line && line.text.trim()) out.push({ page: p, text: line.text.replace(/\s+/g, ' ').trim(), size: line.size, y: line.y }); line = null; };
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
      await nextTurn();
    }
  } finally {
    await task.destroy();
  }
  return out;
}

/**
 * The lines that are running headers or footers: page numbers anywhere, and, in a PDF of two or more pages, text that
 * stands at the same height on at least half the pages (digits ignored, so "Page 2 of 9" and "Draft v1.3 – 4" repeat).
 */
function runningLines(lines) {
  const pages = new Set(lines.map((l) => l.page)).size;
  const key = (l) => `${Math.round(l.y)}|${l.text.replace(/\d+/g, '#').toLowerCase()}`;
  const onPages = new Map();
  for (const l of lines) { const k = key(l); if (!onPages.has(k)) onPages.set(k, new Set()); onPages.get(k).add(l.page); }
  const repeats = (l) => pages >= 2 && onPages.get(key(l)).size >= Math.max(2, Math.ceil(pages / 2));
  return new Set(lines.filter((l) => PAGE_NUMBER.test(l.text) || repeats(l)));
}

/**
 * The PDF's lines with their headings marked: [{ page, text, level }], level 0 for body text and 1 to 6 for a
 * heading (the largest heading size 1, the next 2, …). Running headers and footers are left out. Throws when the PDF
 * has no text at all (a scanned image): there is nothing to map, and the person should know.
 */
async function pdfLines(file) {
  const all = await readLines(file);
  const running = runningLines(all);
  const lines = all.filter((l) => !running.has(l));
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
