// Lumen server: In-app folder browser, opening files, and folder listings.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { folderExists, isDriveRoot } = require('./workspace');

/**
 * Folder browser data for the in-app folder picker (a native dialog spawned by the server can open behind the
 * browser or on another screen, so Lumen browses folders itself). No path → drives and well-known places.
 */
async function browseFolder(dir) {
  const home = os.homedir();
  const places = [['Home', home], ['Documents', path.join(home, 'Documents')], ['Desktop', path.join(home, 'Desktop')],
    ...Object.entries(process.env).filter(([k, v]) => /^OneDrive/i.test(k) && v).map(([k, v]) => [k === 'OneDrive' ? 'OneDrive' : k.replace(/^OneDrive/i, 'OneDrive '), v])]
    .filter(([, p], i, all) => fs.existsSync(p) && all.findIndex(([, q]) => q === p) === i).map(([name, p]) => ({ name, path: p }));
  if (!dir) {
    const drives = process.platform === 'win32' ? await windowsDrives() : ['/'];
    return { path: '', parent: null, places, dirs: drives.map((d) => ({ name: d, path: d })) };
  }
  const full = path.resolve(dir);
  if (!(await folderExists(full))) throw new Error("That folder doesn't exist.");
  let entries = [];
  try { entries = fs.readdirSync(full, { withFileTypes: true }); } catch { throw new Error("Lumen isn't allowed to open that folder."); }
  const dirs = entries.filter((e) => { try { return e.isDirectory() && !/^[.$]/.test(e.name) && !['node_modules', 'System Volume Information'].includes(e.name); } catch { return false; } })
    .map((e) => ({ name: e.name, path: path.join(full, e.name) })).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const parent = path.dirname(full);
  // drive: a whole drive or share, which the picker refuses as a project folder or another folder.
  return { path: full, parent: parent === full ? '' : parent, drive: isDriveRoot(full), places, dirs };
}
// The drive letters that answer within a second, checked all at once and without holding up the rest of Lumen: a
// mapped network drive that is disconnected can take many seconds to fail.
async function windowsDrives() {
  const probe = (d) => Promise.race([fs.promises.access(d).then(() => d, () => null), new Promise((resolve) => setTimeout(resolve, 1000, null).unref())]);
  return (await Promise.all('CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => probe(`${l}:\\`)))).filter(Boolean);
}

// Files Lumen opens directly in their app. Anything else (programs, scripts, shortcuts, macro-enabled Office files and
// the many other types Windows runs on open) is shown in its folder instead, because the AI can write files here.
const OPENABLE = /\.(docx|dotx|doc|xlsx|xltx|xls|csv|tsv|pptx|potx|ppt|pdf|txt|md|markdown|json|xml|ya?ml|mpp|vtt|srt|log|sql|png|jpe?g|gif|bmp|webp|html?)$/i;
function openPath(p) {
  if (process.platform === 'win32') spawn('explorer.exe', [p], { detached: true, stdio: 'ignore' }).unref();
  else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [p], { detached: true, stdio: 'ignore' }).unref();
}

// Without `all`: the recent-files list (folders up to two levels down). With `all` (the file pickers): every file, up to
// ALL_FILES of them and ALL_DEPTH folders down, so listing a very large folder can't hold up the rest of Lumen.
const ALL_FILES = 5000, ALL_DEPTH = 12;
function listFolder(dir, depth = 0, out = [], root = dir, all = false) {
  if (all ? out.length >= ALL_FILES || depth > ALL_DEPTH : out.length > 300 || depth > 2) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (all && out.length >= ALL_FILES) break;
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listFolder(full, depth + 1, out, root, all);
    else { try { const st = fs.statSync(full); out.push({ path: full, name: e.name, rel: path.relative(root, full), size: st.size, mtime: st.mtimeMs }); } catch {} }
  }
  return out;
}

module.exports = { ALL_FILES, OPENABLE, browseFolder, listFolder, openPath };
