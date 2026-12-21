// Lumen front-end: agent builder guidance. No imports, so tests load it on its own (test/agent-check.test.js).

// Words a one-off task usually starts with ("Summarize this…", "Write a…"). A persona starts "You are…".
const PROMPT_VERBS = ['summarize', 'summarise', 'write', 'turn', 'draft', 'create', 'list', 'rewrite', 'translate', 'explain', 'review', 'generate', 'make', 'convert', 'extract', 'give', 'compare', 'prepare', 'outline', 'analyze', 'analyse', 'find', 'identify', 'check'];

// A new agent with no capabilities, no file access choice, no starter prompts and short instructions that read like a
// single task is really a prompt. Empty instructions are not: they become the default persona.
function looksLikePrompt(agent = {}) {
  if ((agent.skills || []).length || agent.access) return false;
  if ((agent.starters || []).some((s) => String(s || '').trim())) return false;
  const text = String(agent.instructions || '').trim();
  if (!text || text.length > 300) return false;
  const task = text.replace(/^please[\s,]+/i, '');
  if (/^help\s+me\b/i.test(task)) return true; // "Help me write…" asks for one thing; "Help users…" may be a persona.
  const first = task.match(/^[a-z]+/i);
  return !!first && PROMPT_VERBS.includes(first[0].toLowerCase());
}

// The line under Capabilities after "Draft it": which ones it switched on, by title.
function draftSkillsNote(titles = []) {
  return titles.length ? `Lumen switched on: ${titles.join(', ')}. Change them below.` : "Lumen didn't switch any on. Add any it needs below.";
}

// Capabilities in the builder: the switched-on ones first, then the rest, each alphabetical by title.
function orderSkills(skills = [], onIds = []) {
  const byTitle = (x, y) => String(x.title || '').localeCompare(String(y.title || ''), undefined, { sensitivity: 'base' });
  const on = skills.filter((s) => onIds.includes(s.id)).sort(byTitle);
  return [...on, ...skills.filter((s) => !onIds.includes(s.id)).sort(byTitle)];
}

// The Capabilities search box: the words typed appear in the title or the description, in any case.
function skillMatches(skill = {}, query = '') {
  const q = String(query).trim().toLowerCase();
  return !q || `${skill.title || ''} ${skill.description || ''}`.toLowerCase().includes(q);
}

export { PROMPT_VERBS, draftSkillsNote, looksLikePrompt, orderSkills, skillMatches };
