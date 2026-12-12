// Lumen front-end: Shared app state and lookup helpers.

const S = {
  settings: {}, providers: [], assistants: [], assistantOrder: [], recipes: [], prompts: [], convs: [], pipelines: [], runs: [], schedules: [],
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
const provider = () => S.providers.find((p) => p.id === S.settings.providerId && !p.agentOnly) || S.providers.find((p) => !p.agentOnly) || S.providers[0];
const ACCESS = {
  chat: { emoji: '💬', label: 'Just chat', short: 'Chat only', desc: "Answers questions and can search the web. Won't look at your files." },
  read: { emoji: '👀', label: 'Read my files', short: 'Can read files', desc: 'Can open and read documents in your project folder.' },
  edit: { emoji: '✍️', label: 'Create & edit files', short: 'Can edit files', desc: 'Can write new documents and update files in your project folder.' },
};
const COLORS = ['violet', 'teal', 'amber', 'rose', 'blue', 'green', 'slate'];
const EMOJIS = ['✨', '🧭', '📋', '🪶', '📊', '🧠', '🚀', '🎯', '💡', '🛠️', '📈', '🧾', '🗂️', '🤝', '🔍', '🧪', '📣', '🏗️', '💬', '🌱', '⚖️', '🗓️', '🦉', '🎨'];

export { ACCESS, COLORS, EMOJIS, S, assistantById, isLive, provider, setAssistants };
