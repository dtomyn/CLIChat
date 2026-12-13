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
// ---- Other folders a chat can use besides its project folder ----
const MAX_EXTRA_FOLDERS = 20;
// A whole drive or network share ("C:\", "C:", "/", "\\server\share"): giving one to the AI would mean "anywhere".
function isDriveRoot(p) {
  if (typeof p !== 'string' || !p) return false;
  // Long-path spellings: \\?\UNC\server\share is the share \\server\share; \\?\C:\ and \\.\C:\ are the drive C:\.
  p = p.replace(/^[\\/]{2}[?.][\\/]UNC[\\/]/i, '\\\\').replace(/^[\\/]{2}[?.][\\/](?=[A-Za-z]:)/, '');
  if (/^[A-Za-z]:[\\/]?$/.test(p) || /^(\\\\|\/\/)[^\\/]+[\\/][^\\/]+[\\/]?$/.test(p)) return true;
  const abs = path.resolve(p);
  return path.parse(abs).root === abs;
}
// The same folder however it is written: a trailing separator never matters, letter case only off Windows.
const pathKey = (p) => { const abs = path.resolve(String(p)); return process.platform === 'win32' ? abs.toLowerCase() : abs; };
const samePath = (a, b) => pathKey(a) === pathKey(b);
// Why a folder can't be added to a chat, or in Settings to every chat ('' when it can).
function folderProblem(p, workspace, forSettings = false) {
  if (isDriveRoot(p)) return 'Choose a folder, not a whole drive.';
  if (typeof p !== 'string' || !path.isAbsolute(p) || !isDir(p)) return "That folder doesn't exist.";
  if (workspace && samePath(p, workspace)) return forSettings ? "That's already your default notebook." : "That's already this chat's project folder.";
  return '';
}
// A list of other folders as sent by the browser, made safe to store. Folders saved before are kept even when they
// can't be found now (an unplugged drive), so other changes to the list still save; new ones must pass folderProblem.
function cleanFolders(list, { previous = [], workspace, forSettings = false } = {}) {
  if (!Array.isArray(list)) return { folders: [], error: '' };
  const before = Array.isArray(previous) ? previous.filter((q) => typeof q === 'string') : [];
  const folders = [];
  for (const p of list) {
    if (typeof p !== 'string') continue; // older or hand-edited files may hold anything
    const known = before.some((q) => samePath(q, p));
    if (!known) { const problem = folderProblem(p, workspace, forSettings); if (problem) return { folders: [], error: problem }; }
    if (workspace && samePath(p, workspace)) continue;
    if (!folders.some((f) => samePath(f, p))) folders.push(path.resolve(p));
  }
  if (folders.length > MAX_EXTRA_FOLDERS) return { folders: [], error: `Lumen can use at most ${MAX_EXTRA_FOLDERS} other folders.` };
  return { folders, error: '' };
}
// Every folder a chat can use, the project folder first: then the chat's own other folders, then the ones Settings
// gives every chat. Folders that can't be found are left out until they are back, and so is anything a hand-edited
// file holds that could never have been added (a whole drive, a relative path, not text).
function chatFolders(conv, settings) {
  const list = (x) => (Array.isArray(x) ? x : []);
  const folders = typeof conv?.workspace === 'string' && conv.workspace ? [conv.workspace] : [];
  for (const f of [...list(conv?.extraFolders), ...list(settings?.extraFolders)]) {
    if (typeof f === 'string' && path.isAbsolute(f) && !isDriveRoot(f) && isDir(f) && !folders.some((g) => samePath(g, f))) folders.push(f);
  }
  return folders;
}
// The folders a chat's lists name that can't be found now (an unplugged drive), the chat's own first: sent with the
// chat so the app can mark them, never stored.
function missingFolders(conv, settings) {
  const list = (x) => (Array.isArray(x) ? x : []);
  const out = [];
  for (const f of [...list(conv?.extraFolders), ...list(settings?.extraFolders)]) {
    if (typeof f === 'string' && path.isAbsolute(f) && !isDriveRoot(f) && !isDir(f) && !out.some((g) => samePath(g, f))) out.push(f);
  }
  return out;
}
// The full path of `file` when it is a file in one of `folders` (relative paths count from the first, the project
// folder), checked as workspaceFile does; else null.
function folderFile(file, folders) {
  if (typeof file !== 'string' || !file || !Array.isArray(folders) || !folders.length) return null;
  const abs = path.resolve(folders[0], file);
  return folders.some((f) => workspaceFile(abs, f)) ? abs : null;
}
// The first of `folders` that holds `file` as written, or null.
function rootOf(file, folders) {
  if (typeof file !== 'string' || !file) return null;
  const abs = path.resolve(file);
  return (folders || []).find((f) => samePath(f, abs) || inside(abs, path.resolve(f))) || null;
}

// A run name as a folder name: characters Windows refuses removed, trailing dots and spaces trimmed, at most 80
// characters. '' when nothing usable is left.
function cleanRunName(text) {
  const name = String(text || '').slice(0, 200).trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').slice(0, 80);
  return name === '.' || name === '..' ? '' : name;
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'assistant';

module.exports = { chatFolders, cleanAccess, cleanFolders, cleanRunName, folderFile, folderProblem, inside, isDir, isDriveRoot, missingFolders, resolveWorkspace, rootOf, samePath, slug, workspaceFile, writableFile };
