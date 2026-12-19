'use strict';
// Where a notebook folder's program map is kept: <folder>/.lumen/program-map/index.json. It is Lumen's own cache, never
// a user document, so it is written also in a read-only chat. tools/ must not require the server store (lib/store.js),
// so its temp file + rename write is copied here.

const fs = require('fs');
const path = require('path');
const { safeDir } = require('../snapshot');

const VERSION = 1;
const DIR = path.join('.lumen', 'program-map');

const indexPath = (root) => path.join(path.resolve(root), DIR, 'index.json');

/** The saved index, or null when there is none, it can't be read, or it was written by another version. */
function load(root) {
  try {
    const index = JSON.parse(fs.readFileSync(indexPath(root), 'utf8'));
    return index && typeof index === 'object' && index.version === VERSION ? index : null;
  } catch { return null; }
}

let tmpSeq = 0;
// The same retry loop as writeText in lib/store.js: on Windows a rename fails while another handle (a reader,
// antivirus, the search indexer) has the target open; those locks usually clear in milliseconds.
function writeText(file, text) {
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { fs.rmSync(tmp, { force: true }); throw e; }
      if (attempt >= 8) {
        try { fs.writeFileSync(file, text); } finally { fs.rmSync(tmp, { force: true }); }
        return;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 + attempt * 5);
    }
  }
}

/** Saves the index. The folder is made one step at a time inside `root` (a link leading elsewhere is refused). */
function save(root, index) {
  safeDir(path.resolve(root), DIR);
  writeText(indexPath(root), JSON.stringify(index));
}

module.exports = { VERSION, indexPath, load, save };
