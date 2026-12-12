// Lumen server: run settings for lifecycle workflows (plan 24, phase A). A workflow can declare
// `inputs: [{ id, label, required?, choices? }]`, such as a release name, an audience or a region. Run setup asks for
// them, the run keeps the values as `run.inputs` ({ id: value }), and stage instructions get them where they say
// `{{input.<id>}}`. Conditions can test a value (`{ input, is }`, see conditions.js).
// Free of the store, so the `lumen` tool server can check a run proposed from chat the same way.

const INPUTS_MAX = 10, LABEL_MAX = 80, VALUE_MAX = 200, CHOICES_MAX = 20;
const ID = /^[a-z][a-z0-9_-]{0,31}$/i;
// `{{input.<id>}}` in instructions. The id part can't contain braces or spaces, so the match stays linear.
const PLACEHOLDER = /\{\{input\.([^{}\s]{1,64})\}\}/g;
// Written in instructions when an optional setting was left empty.
const NOT_SET = '(not set)';

// One line of plain text: control characters become spaces, runs of white space one space, and the ends are trimmed.
const cleanText = (v) => String(v).replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
const keyOf = (v) => cleanText(v).toLowerCase();
// A run's value for a setting: only the values object's own entries count, so an id such as "constructor" or
// "toString" never reads a member every object inherits.
const own = (values, id) => (values && typeof values === 'object' && Object.hasOwn(values, id) ? values[id] : undefined);

/**
 * Check a workflow's `inputs` as the editor or the API sent them.
 * @returns {{ inputs: object[] } | { error: string }} the cleaned list (empty when there are none), or why it can't be saved.
 */
function validateInputDefs(list) {
  if (list === undefined || list === null) return { inputs: [] };
  if (!Array.isArray(list) || list.length > INPUTS_MAX) return { error: `A workflow can have up to ${INPUTS_MAX} run settings.` };
  const inputs = [], seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: 'Each run setting needs a name and a label.' };
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!ID.test(id)) return { error: 'Give each run setting a simple name of up to 32 letters, digits, - or _, starting with a letter (for example "release").' };
    if (seen.has(id.toLowerCase())) return { error: `Each run setting needs a different name; "${id}" is used twice.` };
    seen.add(id.toLowerCase());
    const label = item.label === undefined || item.label === null || item.label === '' ? id : cleanText(item.label);
    if (!label || label.length > LABEL_MAX) return { error: `Give the run setting "${id}" a label of 1 to ${LABEL_MAX} characters.` };
    if (item.required !== undefined && typeof item.required !== 'boolean') return { error: `Set whether the run setting "${label}" is required.` };
    let choices;
    if (item.choices !== undefined && item.choices !== null && !(Array.isArray(item.choices) && !item.choices.length)) {
      const raw = Array.isArray(item.choices) ? item.choices : [];
      const values = raw.map((c) => (typeof c === 'string' ? cleanText(c) : ''));
      if (!values.length || values.length > CHOICES_MAX || values.some((c) => !c || c.length > VALUE_MAX) || new Set(values.map((c) => c.toLowerCase())).size !== values.length) {
        return { error: `Give the run setting "${label}" up to ${CHOICES_MAX} different choices of up to ${VALUE_MAX} characters each, or none.` };
      }
      choices = values;
    }
    inputs.push({ id, label, ...(item.required ? { required: true } : {}), ...(choices ? { choices } : {}) });
  }
  return { inputs };
}

/**
 * The `{{input.<id>}}` placeholders in a text that name no declared setting, in the order first used.
 * @param {string} text
 * @param {object[]} defs the workflow's (validated) inputs
 */
function unknownPlaceholders(text, defs = []) {
  const known = new Set((defs || []).map((d) => d.id));
  const out = [];
  for (const m of String(text || '').matchAll(PLACEHOLDER)) if (!known.has(m[1]) && !out.includes(m[1])) out.push(m[1]);
  return out;
}

/**
 * Check the values given when a run is created against the workflow's settings, the same way for the run setup, the
 * API and a run proposed from chat.
 * @param {object[]} defs the workflow's inputs (none for workflows from before run settings)
 * @param {object} [given] { id: value }
 * @returns {{ inputs: object } | { error: string }} the values to store (only the filled-in ones), or why the run can't
 *   be created
 */
function cleanRunInputs(defs = [], given) {
  defs = Array.isArray(defs) ? defs : [];
  if (given !== undefined && given !== null && (typeof given !== 'object' || Array.isArray(given))) return { error: 'Enter the run settings as names and values.' };
  const values = given || {};
  for (const key of Object.keys(values)) {
    if (!defs.some((d) => d.id === key)) return { error: defs.length ? `This workflow has no run setting called "${key}". Its settings are: ${defs.map((d) => `"${d.id}" (${d.label})`).join(', ')}.` : 'This workflow has no run settings.' };
  }
  const inputs = {};
  for (const d of defs) {
    const raw = own(values, d.id);
    if (raw !== undefined && raw !== null && typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') return { error: `Enter "${d.label}" as text.` };
    let value = raw === undefined || raw === null ? '' : cleanText(raw);
    if (value.length > VALUE_MAX) return { error: `Keep "${d.label}" to ${VALUE_MAX} characters or fewer.` };
    if (!value) {
      if (d.required) return { error: `Fill in "${d.label}" before creating the run.` };
      continue;
    }
    if (d.choices) {
      const match = d.choices.find((c) => c.toLowerCase() === value.toLowerCase());
      if (!match) return { error: `Choose one of the listed values for "${d.label}": ${d.choices.join(', ')}.` };
      value = match;
    }
    inputs[d.id] = value;
  }
  return { inputs };
}

/**
 * Put the run's values into a text where it says `{{input.<id>}}`. A declared setting left empty reads "(not set)";
 * a placeholder naming no declared setting is left as it is.
 */
function fillInputs(text, defs = [], values = {}) {
  const known = new Map((defs || []).map((d) => [d.id, d]));
  return String(text || '').replace(PLACEHOLDER, (all, id) => (known.has(id) ? (own(values, id) || NOT_SET) : all));
}

// Whether a run's value for a setting is one of the values a condition names (compared without case).
function inputMatches(values, id, list) {
  const v = own(values, id);
  if (typeof v !== 'string' || !v) return false;
  return (list || []).some((x) => keyOf(x) === keyOf(v));
}

// The run's settings in plain words, e.g. "Release: 2026.1 · Audience: Board" ('' when it has none).
function describeInputs(defs = [], values = {}) {
  return (defs || []).filter((d) => own(values, d.id)).map((d) => `${d.label}: ${own(values, d.id)}`).join(' · ');
}

module.exports = { CHOICES_MAX, INPUTS_MAX, LABEL_MAX, NOT_SET, VALUE_MAX, cleanRunInputs, cleanText, describeInputs, fillInputs, inputMatches, unknownPlaceholders, validateInputDefs };
