// Lumen front-end: what Find (find.js) lists for a search, kept free of the page and of other modules so a unit test
// can load it on its own (test/find-match.test.js). find.js hands it the lists from S and draws the result.

const lc = (s) => String(s ?? '').toLowerCase();
const words = (q) => lc(q).split(/\s+/).filter(Boolean);
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
const LIMIT = 5; // rows a group shows until its "Show all N" row is picked
const RECENT = 3; // recent chats under an empty box

// The places Find can take you to, matched on the label. `id` is what find.js opens.
const GO_TO = [
  { id: 'settings', emoji: '⚙️', name: 'Settings' },
  { id: 'notebook', emoji: '📓', name: 'Notebook' },
  { id: 'samples', emoji: '📦', name: 'Samples' },
  { id: 'insights', emoji: '📊', name: 'Insights' },
  { id: 'new-agent', emoji: '✨', name: 'Create an agent' },
  { id: 'new-task', emoji: '🧩', name: 'New guided task' },
  { id: 'shortcuts', emoji: '⌨️', name: 'Keyboard shortcuts' },
];

// One row per item: { kind, id, emoji, name, sub, badge, text }. `text` is what the words must all appear in.
const agentRows = (agents, agentText) => agents.map((a) => ({ kind: 'agent', id: a.id, emoji: a.emoji || '✨', name: a.name || '', sub: a.tagline || '', text: lc(agentText(a)) }));
const taskRows = (recipes, lumenOnly) => recipes.map((r) => ({ kind: 'task', id: r.id, emoji: r.emoji || '✨', name: r.name || '', sub: r.category || 'Other', badge: !!lumenOnly(r), text: lc([r.name, r.description, r.category].filter(Boolean).join(' ')) }));
const promptRows = (prompts) => prompts.map((p) => ({ kind: 'prompt', id: p.id, emoji: '📝', name: p.title || '', sub: p.text || '', text: lc([p.title, p.text, p.topic, p.group].filter(Boolean).join(' ')) }));
const workflowRows = (pipelines) => pipelines.map((p) => {
  const stages = Array.isArray(p.stages) ? p.stages : [];
  return { kind: 'workflow', id: p.id, emoji: p.emoji || '🔄', name: p.name || '', sub: `${stages.length} ${stages.length === 1 ? 'stage' : 'stages'}`, text: lc([p.name, ...stages.map((s) => s.name)].filter(Boolean).join(' ')) };
});
// Chats: the title and the preview (the start of the last message), newest first. Chats found by searching inside them
// (hitRows below) come after these.
const chatRows = (convs, chatEmoji, chatWhen) => [...convs].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  .map((c) => ({ kind: 'chat', id: c.id, emoji: chatEmoji(c), name: c.title || 'Untitled chat', sub: chatWhen(c), text: lc([c.title, c.preview].filter(Boolean).join(' ')) }));
// Chats the server found by what was said in them (GET /api/conversations/search, intent 84): { id, title, updatedAt,
// messageId, excerpt, more, last }. The excerpt arrives escaped with <b> marks; here it is plain text again. Chats the
// title and preview already list are not repeated unless the match is in an older message.
const plainExcerpt = (html) => String(html ?? '').replace(/<\/?b>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const hitRows = (hits, titled, chatEmoji) => hits.filter((h) => !(titled.has(h.id) && h.last)).map((h) => ({
  kind: 'chat', id: h.id, messageId: h.messageId || '', emoji: chatEmoji({ id: h.id }), name: h.title || 'Untitled chat',
  sub: `${plainExcerpt(h.excerpt)}${h.more ? ` (+${h.more} more in this chat)` : ''}`, text: '',
}));
const goRows = () => GO_TO.map((g) => ({ kind: 'go', id: g.id, emoji: g.emoji, name: g.name, sub: '', text: lc(g.name) }));

// Every typed word must appear in the row's text (the Agents page rule). Rows whose name holds every word come first,
// then A to Z; `keepOrder` keeps the given order instead (chats stay newest first).
function rank(rows, ws, { keepOrder = false } = {}) {
  const hits = rows.filter((r) => ws.every((w) => r.text.includes(w)));
  if (keepOrder) return hits;
  const named = (r) => ws.every((w) => lc(r.name).includes(w));
  return hits.sort((a, b) => named(b) - named(a) || byName(a, b));
}

// The groups Find shows for `q`, in order, each { key, label, rows, total }. `rows` is cut to five unless the group's
// key is in `expanded`; `total` is how many matched. An empty box gives "Start a new chat", the recent chats and the
// pinned agents. `src` holds the lists (agents already narrowed to the ones Find may offer) and small helpers.
function findGroups(src, q, { expanded = new Set() } = {}) {
  const {
    agents = [], recipes = [], prompts = [], pipelines = [], convs = [], pinnedAgents = [],
    agentText = (a) => [a.name, a.tagline, a.description].filter(Boolean).join(' '),
    lumenOnly = () => false, chatEmoji = () => '💬', chatWhen = () => '', chatHits = [],
  } = src;
  const ws = words(q);
  const cut = (key, label, rows) => ({ key, label, rows: expanded.has(key) ? rows : rows.slice(0, LIMIT), total: rows.length });
  if (!ws.length) {
    const pinned = pinnedAgents.map((id) => agents.find((a) => a.id === id)).filter(Boolean);
    return [
      { key: 'start', label: '', rows: [{ kind: 'new', id: 'new', emoji: '✏️', name: 'Start a new chat', sub: '' }], total: 1 },
      cut('recent', 'Recent chats', chatRows(convs, chatEmoji, chatWhen).slice(0, RECENT)),
      cut('pinned', 'Pinned agents', agentRows(pinned, agentText)),
    ].filter((g) => g.total);
  }
  return [
    cut('agents', 'Agents', rank(agentRows(agents, agentText), ws)),
    cut('tasks', 'Guided tasks', rank(taskRows(recipes, lumenOnly), ws)),
    cut('prompts', 'Prompts', rank(promptRows(prompts), ws)),
    cut('workflows', 'Workflows', rank(workflowRows(pipelines), ws)),
    cut('chats', 'Chats', (() => {
      const titled = rank(chatRows(convs, chatEmoji, chatWhen), ws, { keepOrder: true });
      return [...titled, ...hitRows(chatHits, new Set(titled.map((r) => r.id)), chatEmoji)];
    })()),
    cut('go', 'Go to', rank(goRows(), ws)),
  ].filter((g) => g.total);
}

export { GO_TO, LIMIT, findGroups, plainExcerpt, rank, words };
