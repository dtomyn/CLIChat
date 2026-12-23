// Lumen front-end: Shared app state and lookup helpers.

const S = {
  settings: {}, providers: null, // null = the engine check has not answered yet
  assistants: [], assistantOrder: [], skills: [], recipes: [], prompts: [], convs: [], pipelines: [], runs: [], schedules: [],
  view: 'home', current: null, search: '',
  live: new Map(), // conversationId -> { ac, msg }
  draft: { text: '', attachments: [], assistantId: null, access: null },
  openSteps: new Set(), recipeTab: 'All', promptTab: '', agentTab: 'All',
  editing: null, // id of the user message being edited inline
  jumpTo: null, // { id, messageId }: a search result to scroll to once its chat is drawn
  retired: {}, retiredNotice: [], // built-in agents Lumen no longer ships: old id -> { name, to } (intent 102)
};
// Agents are kept A to Z for the lists and pickers; `assistantOrder` keeps the server's order (built-ins first,
// Lumen at the top, then the user's own) for the Agents page's "Original order".
function setAssistants(list) {
  S.assistantOrder = list.map((a) => a.id);
  S.assistants = [...list].sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
}
// Agent categories: the same names as the guided tasks, and the same list as lib/builtin-agents.js (test/agent-files.test.js checks).
const AGENT_CATEGORIES = ['Architecture', 'Azure DevOps', 'Budgets & Excel', 'Change & training', 'Data', 'Delivery lifecycle', 'Engineering', 'Everyday', 'Integration', 'Project plans', 'Projects', 'Quality engineering', 'Release', 'Security'];
const MY_AGENTS = 'My agents';
// Agents that run in Microsoft Foundry cannot answer until the project address is set up.
const isFoundryAgent = (a) => !!a?.foundry?.agent;
const foundryReady = () => !!(S.providers || []).find((p) => p.id === 'foundry')?.available;
// Whether a chat with this agent goes to Microsoft Foundry: only once the project address is set. Until then its regular
// twin answers on the engine used for other chats (the server's foundryConfigured in lib/server/chat.js).
const runsInFoundry = (a) => {
  if (!isFoundryAgent(a)) return false;
  const p = (S.providers || []).find((x) => x.id === 'foundry');
  return p ? !!(p.available || p.configured) : !!S.settings?.foundry?.endpoint; // the address in Settings until the engine check answers
};
// The agents a picker offers: Foundry agents only when Foundry is set up, even when pinned or already in use (plan 32;
// a chat whose Contoso agent can't run is answered by its regular twin). `main` keeps today's A to Z order; `foundry`
// comes last, under its own heading. The arguments are kept for the callers.
function pickableAgents(currentId, pins = []) {
  return { main: S.assistants.filter((a) => !isFoundryAgent(a)), foundry: foundryReady() ? S.assistants.filter(isFoundryAgent) : [] };
}
// <option>s for an agent <select>, with the Foundry agents last in their own group. The agent in use is always there and
// selected, so saving a form never changes it by itself: a retired id shows the agent that took over, a hidden Foundry
// agent is listed on its own, and an id nobody knows (a deleted agent) keeps its place until another one is chosen.
function agentOptionsHTML(currentId, pins = []) {
  // a local escape: importing esc from utils.js would make a circular import
  const e = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const cur = agentIdNow(currentId);
  const opt = (a) => `<option value="${e(a.id)}" ${a.id === cur ? 'selected' : ''}>${e(a.emoji)} ${e(a.name)}</option>`;
  const { main, foundry } = pickableAgents(currentId, pins);
  const inUse = !cur || [...main, ...foundry].some((a) => a.id === cur) ? '' : opt(S.assistants.find((a) => a.id === cur) || { id: cur, emoji: '🗑️', name: 'Deleted agent' });
  return inUse + main.map(opt).join('') + (foundry.length ? `<optgroup label="Microsoft Foundry">${foundry.map(opt).join('')}</optgroup>` : '');
}
const isLive = (conv) => !!conv && [...S.live.values()].some((l) => l.conv === conv);
// A retired built-in agent's id means the agent that took over its work (the server's lib/retired-agents.js resolves it the
// same way); `retiredAgent` gives { name, to } for an id Lumen no longer ships, for the notes that say where it went.
const retiredAgent = (id) => (!S.assistants.some((a) => a.id === id) && S.retired && Object.hasOwn(S.retired, id) ? S.retired[id] : null);
const agentIdNow = (id) => retiredAgent(id)?.to || id;
const assistantById = (id) => S.assistants.find((a) => a.id === id) || S.assistants.find((a) => a.id === retiredAgent(id)?.to) || S.assistants[0] || { id: 'lumen', name: 'Lumen', emoji: '✨', color: 'violet' };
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

export { AGENT_CATEGORIES, MY_AGENTS, agentIdNow, agentOptionsHTML, foundryReady, runsInFoundry, isFoundryAgent, pickableAgents, ACCESS, COLORS, accessDesc, webOn, EMOJIS, S, assistantById, chatFolders, folderOf, enginesKnown, isLive, pillFolders, provider, retiredAgent, savedTo, setAssistants };
