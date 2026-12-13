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
// The folder to work in: `ws` when it can be a project folder, else the default notebook saved in Settings, else the
// default one. A whole drive never can, even one saved before Lumen refused them: it is passed over like a missing folder.
// Looked at in the background (folderExists), so a folder on a share that can't be reached holds up nothing.
async function resolveWorkspace(ws) {
  if (!(await workspaceProblem(ws))) return ws;
  const saved = store().settings.get().workspace;
  return !(await workspaceProblem(saved)) ? saved : defaultWorkspace();
}
// The same, looking synchronously: it holds up the whole server for as long as the disk takes (about 20 seconds for a
// share that can't be reached). Only for code that can't wait, such as creating a workflow run.
function resolveWorkspaceSync(ws) {
  const usable = (p) => { try { return typeof p === 'string' && !!p && !isDriveRoot(p) && fs.statSync(p).isDirectory(); } catch { return false; } };
  if (usable(ws)) return ws;
  const saved = store().settings.get().workspace;
  return usable(saved) ? saved : defaultWorkspace();
}
// Said when a whole drive or network share is chosen as a project folder or as another folder.
const WHOLE_DRIVE = 'Choose a folder, not a whole drive.';
// Why a folder can't be a project folder (a chat's, the default notebook, a schedule's or a workflow run's): '' when it
// can. The path is checked as written first, so a share is never looked up on the network; then the folder is looked at
// in the background (folderExists).
async function workspaceProblem(p) {
  if (isDriveRoot(p)) return WHOLE_DRIVE;
  return (await folderExists(p)) ? '' : 'Choose an existing project folder.';
}
// Said when a chat saved before whole drives were refused still has one as its project folder. The chat still opens,
// but no reply runs there and it isn't copied until it has a folder.
const wholeDriveChat = (ws) => `This chat's project folder is a whole drive (${ws}). Choose a folder for this chat, then try again.`;
// ("..notes.md" is a name inside the folder; only ".." itself or "..\" leads out.)
const inside = (child, parent) => { const rel = path.relative(parent, child); return !!rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel); };
// Access levels the API accepts. The providers also know "full" (shell commands), which is never reachable from the UI.
const ACCESS_LEVELS = ['chat', 'read', 'edit'];
const cleanAccess = (v, fallback = 'read') => (ACCESS_LEVELS.includes(v) ? v : fallback);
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

// ---- Whether a folder can be found, without holding up the rest of Lumen ----
// On Windows a folder on a network share that can't be reached (the VPN is off) takes about 20 seconds to fail, and a
// synchronous look holds up every other request for that long. So folders are looked at in the background, and one
// that doesn't answer within FOLDER_CHECK_MS counts as "can't be found" (long enough for a share that works but is slow
// to answer over a VPN).
const FOLDER_CHECK_MS = 2000;
// The looks still out, by folder. A folder is looked at once at a time however often it is asked about, since each look
// that hangs keeps one of Node's few background threads busy; once its time is up, the answer is "no" at once.
const looking = new Map();
function folderExists(p) {
  if (typeof p !== 'string' || !p) return Promise.resolve(false);
  const key = pathKey(p);
  let look = looking.get(key);
  if (!look) {
    look = { started: Date.now(), done: fs.promises.stat(p).then((st) => st.isDirectory(), () => false) };
    looking.set(key, look);
    look.done.then(() => looking.delete(key));
  }
  const left = look.started + FOLDER_CHECK_MS - Date.now();
  if (left <= 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    const late = setTimeout(resolve, left, false);
    look.done.then((found) => { clearTimeout(late); resolve(found); });
  });
}
// Which of `paths` can be found now, all looked at at once: a function answering for each path (anything not among
// `paths` counts as can't be found).
async function foundFolders(paths) {
  const found = new Set();
  await Promise.all(paths.map(async (p) => { if (await folderExists(p)) found.add(pathKey(p)); }));
  return (p) => typeof p === 'string' && !!p && found.has(pathKey(p));
}

// Why a folder can't be added to a chat, or in Settings to every chat ('' when it can).
async function folderProblem(p, workspace, forSettings = false) {
  if (isDriveRoot(p)) return WHOLE_DRIVE;
  if (typeof p !== 'string' || !path.isAbsolute(p) || !(await folderExists(p))) return "That folder doesn't exist.";
  if (workspace && samePath(p, workspace)) return forSettings ? "That's already your default notebook." : "That's already this chat's project folder.";
  return '';
}
// A list of other folders as sent by the browser, made safe to store. Folders saved before are kept even when they
// can't be found now (an unplugged drive), so other changes to the list still save; new ones must pass folderProblem.
async function cleanFolders(list, { previous = [], workspace, forSettings = false } = {}) {
  if (!Array.isArray(list)) return { folders: [], error: '' };
  const before = Array.isArray(previous) ? previous.filter((q) => typeof q === 'string') : [];
  const folders = [];
  for (const p of list) {
    if (typeof p !== 'string') continue; // older or hand-edited files may hold anything
    const known = before.some((q) => samePath(q, p));
    if (!known) { const problem = await folderProblem(p, workspace, forSettings); if (problem) return { folders: [], error: problem }; }
    if (workspace && samePath(p, workspace)) continue;
    if (!folders.some((f) => samePath(f, p))) folders.push(path.resolve(p));
  }
  if (folders.length > MAX_EXTRA_FOLDERS) return { folders: [], error: `Lumen can use at most ${MAX_EXTRA_FOLDERS} other folders.` };
  return { folders, error: '' };
}
// The other folders a chat's lists name, the chat's own first, leaving out anything a hand-edited file holds that could
// never have been added (a whole drive, a relative path, not text).
function namedFolders(conv, settings) {
  const list = (x) => (Array.isArray(x) ? x : []);
  return [...list(conv?.extraFolders), ...list(settings?.extraFolders)].filter((f) => typeof f === 'string' && path.isAbsolute(f) && !isDriveRoot(f));
}
// Every folder a chat can use, the project folder first: then the chat's own other folders, then the ones Settings
// gives every chat. Folders that can't be found (`found`, from foundFolders) are left out until they are back.
function usableFolders(conv, settings, found) {
  const folders = typeof conv?.workspace === 'string' && conv.workspace ? [conv.workspace] : [];
  for (const f of namedFolders(conv, settings)) if (found(f) && !folders.some((g) => samePath(g, f))) folders.push(f);
  return folders;
}
// The same, looking at the folders now.
async function chatFolders(conv, settings) {
  return usableFolders(conv, settings, await foundFolders(namedFolders(conv, settings)));
}
// The folders a chat's lists name that can't be found now (an unplugged drive, a share without the VPN), the chat's own
// first: sent with the chat so the app can mark them, never stored.
async function missingFolders(conv, settings) {
  const named = namedFolders(conv, settings), found = await foundFolders(named), out = [];
  for (const f of named) if (!found(f) && !out.some((g) => samePath(g, f))) out.push(f);
  return out;
}
// The full path of `file` when it is a file in one of `folders` (relative paths count from the first, the project
// folder), checked as workspaceFile does; else null.
function folderFile(file, folders) {
  if (typeof file !== 'string' || !file || !Array.isArray(folders) || !folders.length) return null;
  const abs = path.resolve(folders[0], file);
  return folders.some((f) => workspaceFile(abs, f)) ? abs : null;
}

// A run name as a folder name: characters Windows refuses removed, trailing dots and spaces trimmed, at most 80
// characters. '' when nothing usable is left.
function cleanRunName(text) {
  const name = String(text || '').slice(0, 200).trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').slice(0, 80);
  return name === '.' || name === '..' ? '' : name;
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'assistant';

module.exports = { WHOLE_DRIVE, chatFolders, cleanAccess, cleanFolders, cleanRunName, folderExists, folderFile, folderProblem, foundFolders, inside, isDriveRoot, missingFolders, namedFolders, resolveWorkspace, resolveWorkspaceSync, samePath, slug, usableFolders, wholeDriveChat, workspaceFile, workspaceProblem, writableFile };
