// Lumen server: "Draft it" in the workflow editor (intent 77). The AI engine suggests a name, an icon and 2 to 8 stages
// for a described process; the answer is checked here the way a saved workflow is checked (validatePipeline) and
// returned for the editor to fill its form. Nothing is saved: the person saves the workflow themselves.
const store = require('../store');
const registry = require('../../providers');
const { validatePipeline } = require('./lifecycle');

const UNUSABLE = "Lumen couldn't draft that. Describe it differently, or add the stages yourself.";
const MIN_STAGES = 2, MAX_STAGES = 8;
const FALLBACK_AGENT = 'lumen';

// The agents a drafted stage may use: this install's own agents. Agents hosted in Microsoft Foundry are left out (they
// need Foundry set up), and shared team agents are not in the store (workflows can't use them).
const draftAgents = () => store.assistants.all().filter((a) => a && a.id && !a.foundry?.agent);

// "Security review" → "security-review": the part of an output filename after its number.
const slugOf = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'stage';
const outputFor = (index, name) => `${String(index + 1).padStart(2, '0')}-${slugOf(name)}.md`;

function draftPrompt(description, agents) {
  return `Design a delivery workflow for business users based on this description:

"${String(description).replace(/"/g, "'")}"

A workflow is a list of stages that run one after another. Each stage is done by one AI agent, which writes one Markdown document that a person reviews before the next stage starts.
Return ONLY minified JSON with keys: name (2-5 words), emoji (one emoji), stages (an array of ${MIN_STAGES} to ${MAX_STAGES} stages in order, each with keys: name (2-4 words), agent (one agent id chosen only from the list below), instructions (2-4 sentences telling the agent what to produce; in the first stage write {{sources}} where the run's source files belong, and in later stages write {{prev}} where the previous stage's approved output belongs)). No markdown fences.

Agents: ${agents.map((a) => `"${a.id}" = ${a.name}${a.tagline ? `: ${a.tagline}` : ''}`).join('; ')}`;
}

/**
 * Turn the engine's answer into a workflow the editor can show: stages one after another, each with an agent this install
 * has (an unknown agent becomes Lumen), and the source files or the previous output in its instructions. Every stage
 * needs a person's approval (no `gate: false`), and nothing else is set: no conditions, loops, checks or run settings.
 * Throws UNUSABLE when the answer is not JSON, has fewer than 2 or more than 8 stages, or fails the workflow check.
 * @param {string} raw     the engine's answer
 * @param {object[]} [agents] the agents a stage may use (default: draftAgents())
 * @returns {{ name: string, emoji: string, stages: object[], gateCheck: null }}
 */
function checkDraft(raw, agents = draftAgents()) {
  const fail = () => { throw new Error(UNUSABLE); };
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) fail();
  let d;
  try { d = JSON.parse(m[0]); } catch { fail(); }
  if (!d || typeof d !== 'object' || !Array.isArray(d.stages) || d.stages.length < MIN_STAGES || d.stages.length > MAX_STAGES) fail();
  const ids = new Set(agents.map((a) => a.id));
  const fallback = ids.has(FALLBACK_AGENT) ? FALLBACK_AGENT : agents[0]?.id;
  if (!fallback) fail();
  const stages = d.stages.map((s, i) => {
    if (!s || typeof s !== 'object') fail();
    const name = (typeof s.name === 'string' ? s.name.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 80).trim() : '') || `Stage ${i + 1}`;
    const agent = typeof s.agent === 'string' ? s.agent : typeof s.assistantId === 'string' ? s.assistantId : '';
    // No run settings are drafted, so a run-setting placeholder is left as its plain name.
    let prompt = String(typeof s.instructions === 'string' ? s.instructions : typeof s.prompt === 'string' ? s.prompt : '').replace(/\{\{input\.([^{}\s]{1,64})\}\}/g, '$1').trim();
    const placeholder = i ? '{{prev}}' : '{{sources}}';
    if (!prompt.includes(placeholder)) prompt = `From ${placeholder}: ${prompt || "create this stage's deliverable."}`;
    return { id: `stage-${i + 1}`, name, assistantId: ids.has(agent) ? agent : fallback, output: outputFor(i, name), prompt: prompt.slice(0, 8000) };
  });
  const name = (typeof d.name === 'string' ? d.name.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 80).trim() : '') || 'New workflow';
  const emoji = typeof d.emoji === 'string' && d.emoji.trim() && d.emoji.trim().length <= 8 && !/[\x00-\x1f]/.test(d.emoji) ? d.emoji.trim() : '🔄';
  const { pipeline, error } = validatePipeline({ name, emoji, stages });
  if (error) fail();
  const { id, ...draft } = pipeline;
  return draft;
}

/** Ask the engine in Settings for a draft workflow for `description`; checked by checkDraft. */
async function draftPipeline(description) {
  const text = String(description || '').trim();
  if (!text) throw new Error('Describe your process first.');
  const provider = registry.get(store.settings.get().providerId) || registry.get('claude-cli');
  if (!provider?.complete) throw new Error(UNUSABLE);
  let raw;
  try { raw = await provider.complete({ prompt: draftPrompt(text.slice(0, 2000), draftAgents()) }); } catch { throw new Error(UNUSABLE); }
  return checkDraft(raw);
}

module.exports = { MAX_STAGES, MIN_STAGES, UNUSABLE, checkDraft, draftAgents, draftPipeline, draftPrompt, outputFor, slugOf };
