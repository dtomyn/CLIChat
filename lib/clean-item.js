// An agent, guided task or prompt as it may be saved: used for items sent by the page (lib/server/routes/library.js)
// and for items read from a team library folder (lib/team-library.js, intent 80).
const { cleanAccess } = require('./server/workspace');

// Ids and colours end up in HTML attributes and file names, so keep them to simple characters. null when the item can't
// be saved at all (not an object, or an id with other characters).
function cleanItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  if ('id' in item && !/^[A-Za-z0-9_-]{1,80}$/.test(String(item.id))) return null;
  if ('color' in item && item.color != null && !/^[A-Za-z0-9-]{0,30}$/.test(String(item.color))) delete item.color;
  if ('access' in item && item.access != null) item.access = cleanAccess(item.access);
  delete item.customized; delete item.updateAvailable; // worked out when listed (intent 81), never stored
  delete item.shared; // marks an item read from the team library (intent 80), never stored
  return item;
}

module.exports = { cleanItem };
