// The project-folder boundary shared by Lumen's tool servers. A path is inside the folder only if it is inside it both
// as written and on disk, so a link or junction inside the folder that points outside it counts as outside.

const fs = require('fs');
const path = require('path');

/**
 * Where `full` really is on disk: the nearest existing ancestor with links and junctions resolved, plus the parts
 * that don't exist yet. So "linked-folder/new/report.xlsx" counts as wherever "linked-folder" points.
 */
function realOf(full) {
  const rest = [];
  let dir = full;
  for (;;) {
    try { return path.join(fs.realpathSync(dir), ...rest); } catch {}
    const up = path.dirname(dir);
    if (up === dir) return full;
    rest.unshift(path.basename(dir)); dir = up;
  }
}

/** True when the absolute path `full` is outside `root`, as written or once links and junctions are resolved. */
function outsideRoot(root, full) {
  const rel = path.relative(root, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return true;
  let realRoot = root; try { realRoot = fs.realpathSync(root); } catch {}
  const realRel = path.relative(realRoot, realOf(full));
  return realRel.startsWith('..') || path.isAbsolute(realRel); // a link inside the folder that points outside it counts as outside
}

/**
 * The chat's other folders as Lumen hands them to a tool server (OFFICE_MCP_FOLDERS): a JSON list of absolute paths.
 * JSON, not a PATH-style list, because a folder name may itself hold ';' (or ':' off Windows). Anything else means no
 * other folders, so a mangled value can never widen what the tools reach.
 */
function otherFolders(value = process.env.OFFICE_MCP_FOLDERS) {
  let list; try { list = JSON.parse(value || '[]'); } catch { return []; }
  return Array.isArray(list) ? list.filter((f) => typeof f === 'string' && path.isAbsolute(f)).map((f) => path.resolve(f)) : [];
}

/**
 * How a tool names a file in what it reports: relative to `root` (forward slashes) when the file is inside it, in full
 * when it is elsewhere (another of the chat's folders), and by its base name when there is no root.
 */
function citePath(root, file) {
  if (!root) return path.basename(file);
  const r = path.relative(root, file);
  return (r === '..' || r.startsWith(`..${path.sep}`) || path.isAbsolute(r) ? path.resolve(file) : r).split(path.sep).join('/');
}

module.exports = { realOf, outsideRoot, otherFolders, citePath };
