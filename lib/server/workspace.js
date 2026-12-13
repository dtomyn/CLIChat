// Lumen server: Notebook (project) folder resolution and the "inside this folder" checks.
const fs = require('fs');
const path = require('path');
const os = require('os');
// The store is required when first needed, so the `lumen` tool server can use the folder checks without loading it.
const store = () => require('../store');

// Prefer the work OneDrive, so files people make in Lumen are already where Microsoft 365 Copilot can find them.
function oneDriveRoot() {
  for (const k of ['OneDriveCommercial', 'OneDrive']) {
    const v = process.env[k];
    try { if (v && fs.statSync(v).isDirectory()) return v; } catch {}
  }
  return null;
}
function defaultWorkspace() {
  const od = oneDriveRoot();
  const dir = od ? path.join(od, 'Lumen') : path.join(os.homedir(), 'Documents', 'Lumen');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function resolveWorkspace(ws) {
  if (ws && fs.existsSync(ws) && fs.statSync(ws).isDirectory()) return ws;
  const saved = store().settings.get().workspace;
  return saved && fs.existsSync(saved) ? saved : defaultWorkspace();
}
// ("..notes.md" is a name inside the folder; only ".." itself or "..\" leads out.)
const inside = (child, parent) => { const rel = path.relative(parent, child); return !!rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel); };
// Access levels the API accepts. The providers also know "full" (shell commands), which is never reachable from the UI.
const ACCESS_LEVELS = ['chat', 'read', 'edit'];
const cleanAccess = (v, fallback = 'read') => (ACCESS_LEVELS.includes(v) ? v : fallback);
const isDir = (p) => { try { return typeof p === 'string' && !!p && fs.statSync(p).isDirectory(); } catch { return false; } };
// The path is checked as written before the disk is: looking up a path elsewhere could reach out to another computer
// (Windows connects, and signs in, to a \\server\share path an AI reply names). Then links are followed and checked.
function workspaceFile(file, workspace) {
  if (typeof file !== 'string' || !file) return false;
  try {
    const root = fs.realpathSync(workspace);
    const abs = path.resolve(workspace, file);
    if (!inside(abs, path.resolve(workspace)) && !inside(abs, root)) return false;
    const resolved = fs.realpathSync(abs);
    return inside(resolved, root) && fs.statSync(resolved).isFile();
  } catch { return false; }
}
// Whether Lumen may write `file` (an absolute path whose folder the caller has checked is in the project folder): either
// nothing is there yet, or it is a file in the project folder. A link or junction leading out of it, even a broken one,
// is refused, since writing would follow it.
function writableFile(file, workspace) {
  try { fs.lstatSync(file); } catch (e) { return e.code === 'ENOENT'; }
  return workspaceFile(file, workspace);
}
// A run name as a folder name: characters Windows refuses removed, trailing dots and spaces trimmed, at most 80
// characters. '' when nothing usable is left.
function cleanRunName(text) {
  const name = String(text || '').slice(0, 200).trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').slice(0, 80);
  return name === '.' || name === '..' ? '' : name;
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'assistant';

module.exports = { cleanAccess, cleanRunName, inside, isDir, resolveWorkspace, slug, workspaceFile, writableFile };
