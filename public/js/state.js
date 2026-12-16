// Lumen front-end: Shared app state and lookup helpers.

const S = {
  settings: {}, providers: null, // null = the engine check has not answered yet
  assistants: [], assistantOrder: [], recipes: [], prompts: [], convs: [], pipelines: [], runs: [], schedules: [],
  view: 'home', current: null, search: '',
  live: new Map(), // conversationId -> { ac, msg }
  draft: { text: '', attachments: [], assistantId: null, access: null },
  openSteps: new Set(), recipeTab: 'All', promptTab: '',
  editing: null, // id of the user message being edited inline
};
// Agents are kept A to Z for the lists and pickers; `assistantOrder` keeps the server's order (built-ins first,
// Lumen at the top, then the user's own) for the Agents page's "Original order".
function setAssistants(list) {
  S.assistantOrder = list.map((a) => a.id);
  S.assistants = [...list].sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
}
const isLive = (conv) => !!conv && [...S.live.values()].some((l) => l.conv === conv);
const assistantById = (id) => S.assistants.find((a) => a.id === id) || S.assistants[0] || { id: 'lumen', name: 'Lumen', emoji: '✨', color: 'violet' };
const enginesKnown = () => Array.isArray(S.providers);
const provider = () => !S.providers ? undefined : S.providers.find((p) => p.id === S.settings.providerId && !p.agentOnly) || S.providers.find((p) => !p.agentOnly) || S.providers[0];
const ACCESS = {
  chat: { emoji: '💬', label: 'Just chat', short: 'Chat only', desc: "Answers questions. Won't look at your files." },
  read: { emoji: '👀', label: 'Read my files', short: 'Can read files', desc: 'Can open and read documents in your project folder and any other folders you add.' },
  edit: { emoji: '✍️', label: 'Create & edit files', short: 'Can edit files', desc: 'Can write new documents and update files in your project folder and any other folders you add.' },
};
// Whether this chat may search and read the web: the chat's own choice, else Settings (on when neither says).
const webOn = (conv = S.current) => (typeof conv?.web === 'boolean' ? conv.web : S.settings.web !== false);
// An access level's description; "Just chat" only mentions web search while the web is on.
const accessDesc = (key, conv = S.current) => (key === 'chat' && webOn(conv) ? "Answers questions and can search the web. Won't look at your files." : ACCESS[key].desc);
// A chat's folders, the project folder first, then its own other folders and the ones Settings gives every chat (the
// server's chatFolders without the disk check: one that can't be found is shown as such and skipped when listing).
const folderKey = (p) => String(p || '').replace(/[\\/]+$/, '').toLowerCase();
const listOf = (x) => (Array.isArray(x) ? x : []);
function chatFolders(conv = S.current) {
  const out = [];
  for (const f of [conv?.workspace || S.settings.workspace, ...listOf(conv?.extraFolders), ...listOf(S.settings.extraFolders)]) {
    if (typeof f === 'string' && f && !out.some((g) => folderKey(g) === folderKey(f))) out.push(f);
  }
  return out;
}
// The chat folder that holds `file` (the project folder when none does): file actions name it as their folder.
function folderOf(file, conv = S.current) {
  const k = folderKey(file), all = chatFolders(conv);
  return all.find((f) => k.startsWith(`${folderKey(f)}\\`) || k.startsWith(`${folderKey(f)}/`)) || all[0];
}
// The folder pill: how many other folders the chat can use now, and a tooltip listing every folder, marking those the
// server says can't be found (conv.missingFolders).
function pillFolders(conv = S.current) {
  const all = chatFolders(conv), gone = listOf(conv?.missingFolders).map(folderKey);
  const missing = (f) => gone.includes(folderKey(f));
  return { more: all.slice(1).filter((f) => !missing(f)).length, title: all.map((f) => (missing(f) ? `${f} (can't be found)` : f)).join('\n') };
}
// Where a file card says a file was saved: the project folder, or the name of the chat's other folder that holds it.
const baseOf = (p) => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop();
function savedTo(file, conv = S.current) {
  const all = chatFolders(conv), holder = folderOf(file, conv);
  return holder && all.length && folderKey(holder) !== folderKey(all[0]) ? baseOf(holder) : 'your project folder';
}
const COLORS = ['violet', 'teal', 'amber', 'rose', 'blue', 'green', 'slate'];
const EMOJIS = ['✨', '🧭', '📋', '🪶', '📊', '🧠', '🚀', '🎯', '💡', '🛠️', '📈', '🧾', '🗂️', '🤝', '🔍', '🧪', '📣', '🏗️', '💬', '🌱', '⚖️', '🗓️', '🦉', '🎨'];

export { ACCESS, COLORS, accessDesc, webOn, EMOJIS, S, assistantById, chatFolders, folderOf, enginesKnown, isLive, pillFolders, provider, savedTo, setAssistants };
