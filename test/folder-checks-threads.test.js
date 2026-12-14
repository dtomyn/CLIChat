// A folder that is there is still found while looks at shares that don't answer are out. Node looks at the disk on a
// few background threads (4 unless told otherwise), and each look at a share that can't be reached holds one for about
// 20 seconds; with four such shares every other look would wait past its 2-second limit and count as can't be found.
// The server gives Lumen enough threads before anything uses them, so this file loads it first.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-folder-threads-'));
process.env.LUMEN_DATA = path.join(temp, 'data');
process.env.PORT = '0';
const server = require('../server');
const { folderExists } = require('../lib/server/workspace');

test.after(async () => {
  if (!server.listening) await once(server, 'listening');
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

test('a folder that is there is still found while looks at four shares are out', async () => {
  // Stand-ins for four hung looks: jobs that each hold a background thread for about 2.5 seconds, longer than a folder
  // look may take. (Sized on this machine, since computers differ in speed.)
  const probe = Date.now(); crypto.pbkdf2Sync('x', 's', 200_000, 32, 'sha256');
  const rounds = Math.ceil(200_000 * 2500 / Math.max(1, Date.now() - probe));
  const hung = Array.from({ length: 4 }, () => new Promise((resolve) => crypto.pbkdf2('x', 's', rounds, 32, 'sha256', resolve)));
  const started = Date.now();
  assert.equal(await folderExists(temp), true);
  assert.ok(Date.now() - started < 1000, `the look waited ${Date.now() - started} ms for a background thread`);
  await Promise.all(hung);
});
