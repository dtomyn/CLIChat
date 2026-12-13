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

module.exports = { realOf, outsideRoot };
