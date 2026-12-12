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
const inside = (child, parent) => { const rel = path.relative(parent, child); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); };
// Access levels the API accepts. The providers also know "full" (shell commands), which is never reachable from the UI.
const ACCESS_LEVELS = ['chat', 'read', 'edit'];
const cleanAccess = (v, fallback = 'read') => (ACCESS_LEVELS.includes(v) ? v : fallback);
const isDir = (p) => { try { return typeof p === 'string' && !!p && fs.statSync(p).isDirectory(); } catch { return false; } };
function workspaceFile(file, workspace) {
  if (typeof file !== 'string' || !file) return false;
  try {
    const root = fs.realpathSync(workspace);
    const resolved = fs.realpathSync(path.resolve(workspace, file));
    return inside(resolved, root) && fs.statSync(resolved).isFile();
  } catch { return false; }
}
// A run name as a folder name: characters Windows refuses removed, trailing dots and spaces trimmed, at most 80
// characters. '' when nothing usable is left.
function cleanRunName(text) {
  const name = String(text || '').slice(0, 200).trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/[. ]+$/, '').slice(0, 80);
  return name === '.' || name === '..' ? '' : name;
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'assistant';

module.exports = { cleanAccess, cleanRunName, inside, isDir, resolveWorkspace, slug, workspaceFile };
