// Lumen front-end: the first message and the agent of a "Draft an update" chat on the Program map's Possibly out of date
// tab (plan 29). Built in code from the old and new text of what changed, so the AI starts from the facts. Kept free of
// the page and of other modules so a unit test can load it on its own (test/stale-alerts.test.js).

// The agent for the item that refers to the change, by its kind of ID; Lumen for everything else.
const AGENT_BY_FAMILY = { FD: 'functional-designer', TD: 'technical-designer', US: 'story-writer', TC: 'test-designer', CTRL: 'security-control-mapper', CIA: 'change-impact-analyst' };
const draftAgent = (item) => AGENT_BY_FAMILY[item?.family] || 'lumen';

const fileName = (p) => String(p || '').split(/[\\/]/).pop();
// "Docs/BRD.md › 3.2 Fees", "Reqs.xlsx › Reqs!A5".
function place(file, site) {
  const at = site?.at || site?.heading || '';
  return `${file || site?.file || ''}${at ? ` › ${at}` : ''}`;
}
const quote = (text) => String(text).split('\n').map((l) => `> ${l}`).join('\n');
// A document that refers to the change is named by its file ("START.md"), not by its "DOC:" key.
const itemName = (id) => (String(id).startsWith('DOC:') ? fileName(id.slice(4)) : id);

/** The message for one item that refers to a changed one: what changed, before and now, and what to do about it. */
function staleUpdatePrompt(group, item) {
  const s = group.source;
  return [
    `${s.id} changed in ${place(s.file, s.site)}.`,
    'Before:',
    s.oldBody == null ? '> (Lumen has no record of the earlier text.)' : quote(s.oldBody),
    'Now:',
    s.newBody == null ? '> (It is no longer in the file.)' : quote(s.newBody),
    `${itemName(item.id)} in ${place(item.file, item.site)} refers to it. Check whether it still holds.`,
    'If it needs changing and is a Markdown section, call propose_section_update with the whole new section.',
    'If it is a workbook row, use the matching propose tool. If it is Word, give the new text to paste.',
    'If it still holds, say so in one sentence and why.',
    // The link exactly as the map stores it (a document's is "DOC:<path>→…"), so Apply records it as checked.
    ...(item.key ? [`If you call propose_section_update, pass links: ["${item.key}"].`] : []),
  ].join('\n');
}

export { draftAgent, staleUpdatePrompt };
