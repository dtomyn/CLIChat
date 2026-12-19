// Lumen server: One program-map build per folder at a time, shared by the map routes and the folder watcher
// (map-watch.js): a second request for the same folder waits for the first one's promise.
const path = require('path');
const programMap = require('../../tools/program-map/build');

const building = new Map();
const keyOf = (ws) => (process.platform === 'win32' ? path.resolve(ws).toLowerCase() : path.resolve(ws));

/** refresh() of `ws`, or the one already running for it. */
function rebuild(ws) {
  const k = keyOf(ws);
  if (!building.has(k)) building.set(k, programMap.refresh(ws).finally(() => building.delete(k)));
  return building.get(k);
}
/** The build in progress for `ws`, if any. */
const running = (ws) => building.get(keyOf(ws));

module.exports = { rebuild, running, keyOf };
