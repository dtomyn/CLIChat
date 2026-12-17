// The built-in agents that ship with Lumen: one file per agent in <repo>/agents/<id>.json,
// listed by their `order` number (then name). Users' own copies live in data/agents/.
const fs = require('fs');
const path = require('path');

// The one list of agent categories (the guided tasks use the same names; public/js/state.js has the browser's copy).
const CATEGORIES = ['Analysis', 'Architecture', 'Azure DevOps', 'Budgets & Excel', 'Change & training', 'Data', 'Delivery lifecycle', 'Engineering', 'Everyday', 'Integration', 'Project plans', 'Projects', 'Quality engineering', 'Release', 'Security', 'Writing'];
const MINE = 'My agents';

const DIR = path.join(__dirname, '..', 'agents');

function all() {
  let names = [];
  try { names = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')); } catch { /* folder missing */ }
  const items = [];
  for (const f of names) {
    try { const a = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); if (a && a.id) items.push(a); } catch { /* skip unreadable file */ }
  }
  return items.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || String(a.name).localeCompare(String(b.name)));
}

/** Fills in a missing category when agents are listed (nothing is written): the shipped file's, else My agents, else Other. */
let shipped = null;
function withCategory(list) {
  shipped ??= new Map(all().map((a) => [a.id, a.category]));
  return list.map((a) => (a.category ? a : { ...a, category: shipped.get(a.id) || (a.builtin ? 'Other' : MINE) }));
}

module.exports = { DIR, CATEGORIES, MINE, all, withCategory };
