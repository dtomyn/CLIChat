# Agent Builder Guidance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In **Create agent**, warn when a new agent looks like a one-off prompt (with **Save as a prompt instead** / **Create agent anyway**), show which capabilities **Draft it** switched on, and reorder the form.

**Architecture:** The rule and the Draft note text are pure functions in a new import-free browser module `public/js/agent-check.js`, unit-tested by loading it as a `data:` URL (same pattern as `test/find-match.test.js`). `openAssistantBuilder` in `public/js/agents.js` uses them; "Save as a prompt instead" reuses `openPromptEditor` from `public/js/prompt-lab.js`.

**Tech Stack:** Vanilla ES modules, `node --test`, Playwright on `lumen-scratch` (`e2e/start-server.js`, fake engine).

**Spec:** `docs/superpowers/specs/2026-12-20-agent-builder-guidance-design.md`

## Global Constraints

- No new npm dependencies; vanilla JS; one CSS file (`public/app.css`).
- UI text for business users: never "CLI", "session" or "token" (`test/ui-wording.test.js` checks).
- The check fires only for new agents, never on **Save changes**; it never blocks saving.
- Dialog title: `This looks like a one-off prompt`. Text: `Prompts are quicker to reuse from the prompt gallery. You can still make it an agent.` Buttons: `Save as a prompt instead` (primary), `Create agent anyway`.
- Draft note: `Lumen switched on: X, Y. Change them below.` / `Lumen didn't switch any on. Add any it needs below.`
- Field order: Name · Description · Instructions · Capabilities · File access (always visible) · Starter prompts · Icon · Color · Category. Describe/Draft box stays on top.
- No assumption of a fixed skill list (Plan 32 adds user skills to Capabilities).

## Review Focus

1. Instructions with leading spaces, a leading "Please", or lower/upper case verbs → still detected (Task 1 test).
2. Starters containing only spaces count as blank (Task 1 test).
3. Dismissing the check dialog (Escape or ✕) leaves the builder open with everything typed intact (Task 3 e2e).
4. Customizing and saving an existing prompt-like agent never shows the dialog (Task 3 e2e).
5. Empty instructions (which become the default persona) never count as a prompt (Task 1 test).

---

### Task 1: The rule and the note text

**Files:**
- Create: `public/js/agent-check.js` (no imports)
- Test: `test/agent-check.test.js`

**Interfaces:**
- Produces: `looksLikePrompt(agent: { skills?: string[], access?: string, starters?: string[], instructions?: string }) => boolean`; `draftSkillsNote(titles: string[]) => string`; `PROMPT_VERBS: string[]`.

- [ ] **Step 1: Write the failing tests** (load the module like `test/find-match.test.js` line 9)

```js
const base = { skills: [], access: '', starters: ['', '', ''], instructions: 'Summarize this document in five bullets for my sponsor.' };
test('a bare task with nothing else set looks like a prompt', async () => assert.equal((await load()).looksLikePrompt(base), true));
test('leading spaces, "Please" and case do not matter', async () => {
  const { looksLikePrompt } = await load();
  for (const i of ['  summarize the attached notes', 'Please write a status email', 'PLEASE Turn this into a table']) assert.equal(looksLikePrompt({ ...base, instructions: i }), true, i);
});
test('any skill, access choice or real starter makes it an agent', async () => {
  const { looksLikePrompt } = await load();
  assert.equal(looksLikePrompt({ ...base, skills: ['excel'] }), false);
  assert.equal(looksLikePrompt({ ...base, access: 'read' }), false);
  assert.equal(looksLikePrompt({ ...base, starters: ['Review my plan', '', ''] }), false);
});
test('blank-only starters count as none', async () => assert.equal((await load()).looksLikePrompt({ ...base, starters: ['  ', '', ' '] }), true));
test('persona-style, long or empty instructions are not a prompt', async () => {
  const { looksLikePrompt } = await load();
  assert.equal(looksLikePrompt({ ...base, instructions: 'You are a QA lead. Write test cases as tables.' }), false);
  assert.equal(looksLikePrompt({ ...base, instructions: 'Write ' + 'x'.repeat(300) }), false); // 306 chars
  assert.equal(looksLikePrompt({ ...base, instructions: '   ' }), false);
  assert.equal(looksLikePrompt({ ...base, instructions: 'Writers block helper' }), false); // whole word only
});
test('missing fields are tolerated', async () => assert.equal((await load()).looksLikePrompt({ instructions: 'List the risks in this plan' }), true));
test('draft note names the skills or says none', async () => {
  const { draftSkillsNote } = await load();
  assert.equal(draftSkillsNote(['Excel workbooks', 'Meeting → RAID log']), 'Lumen switched on: Excel workbooks, Meeting → RAID log. Change them below.');
  assert.equal(draftSkillsNote([]), "Lumen didn't switch any on. Add any it needs below.");
});
```

- [ ] **Step 2: Run** `node --test test/agent-check.test.js` — Expected: FAIL (module missing).

- [ ] **Step 3: Implement** in `public/js/agent-check.js`. `PROMPT_VERBS` = summarize, summarise, write, turn, draft, create, list, rewrite, translate, explain, review, generate, make, convert, extract, give, compare, prepare, outline. Instructions: trim; empty → false; length > 300 → false; strip a leading `please` (case-insensitive) plus spaces; first word (letters only, lower-cased) must be in `PROMPT_VERBS`. Skills empty/missing, `access` falsy, every starter blank after trim.

- [ ] **Step 4: Run** `node --test test/agent-check.test.js` — Expected: PASS.

- [ ] **Step 5: Commit** `git add public/js/agent-check.js test/agent-check.test.js && git commit -m "Agent builder: rule for agents that look like a prompt"`

### Task 2: Reorder the form and show the Draft note

**Files:**
- Modify: `public/js/agents.js` (`openAssistantBuilder`), `public/app.css` (`.draft-note`), `e2e/start-server.js` (fake `complete`)
- Test: `e2e/agent-builder-guidance.spec.js`

**Interfaces:**
- Consumes: `draftSkillsNote` (Task 1).
- Produces: in the builder, `#fSkillsNote` (hidden until Draft it); File access as a normal `.field` with `#fAccess` (no `<details>`).

- [ ] **Step 1: Fake draft.** In `e2e/start-server.js` `complete`, when the prompt starts with `Design a helpful AI assistant persona`, return JSON `{ name: 'Sheet Helper', emoji: '📊', tagline: 'Tidies workbooks', instructions: 'You are Sheet Helper…', starters: ['Clean this sheet','Find duplicates','Add totals'], skills: ['excel', 'no-such-skill'] }`.

- [ ] **Step 2: Write the failing e2e tests** (open Agents → Create agent as `e2e/agent-search.spec.js` does):
  - `form fields come in order`: the builder's `.field > label` texts, in DOM order, start with `Name`, `Description`, `Instructions`, `Capabilities`, `File access`, `Starter prompts`, `Icon`, `Color`, `Category`; `#fAccess` is visible without clicking anything.
  - `Draft it says which capabilities it switched on`: `#fSkillsNote` hidden; fill `#magicInput`, click `#magicBtn`; `#fSkillsNote` has text `Lumen switched on: Excel workbooks. Change them below.`; only the `excel` toggle is `.active`.

- [ ] **Step 3: Run** `npx playwright test e2e/agent-builder-guidance.spec.js` — Expected: FAIL.

- [ ] **Step 4: Implement.** Move the blocks in the builder template to the spec order (Name gets its own row; Color moves below Icon). Replace the `<details class="advanced">` with `<div class="field"><label>File access</label>…</div>`. Add `<div class="help draft-note" id="fSkillsNote" hidden></div>` under the Capabilities label; after a successful draft set its text to `draftSkillsNote(a.skills.map(id => S.skills.find(s => s.id === id).title))` and unhide it.

- [ ] **Step 5: Run** the spec — Expected: PASS. Also `npx playwright test e2e/agent-search.spec.js` still passes.

- [ ] **Step 6: Commit** `git commit -m "Agent builder: fields in order, Draft it names its capabilities"` (by path).

### Task 3: The "looks like a prompt" dialog

**Files:**
- Modify: `public/js/agents.js`
- Test: `e2e/agent-builder-guidance.spec.js`

**Interfaces:**
- Consumes: `looksLikePrompt` (Task 1); `openPromptEditor(existing, prefill, onSaved)` from `./prompt-lab.js`.

- [ ] **Step 1: Write the failing e2e tests.** Prompt-like input: Name `Sponsor summary`, Instructions `Summarize this document in five bullets for my sponsor.`, nothing else.
  - `Save as a prompt instead opens the prompt dialog filled in`: click Create agent → dialog `This looks like a one-off prompt` visible; click `Save as a prompt instead` → builder gone, `Save a prompt` dialog with title input `Sponsor summary` and prompt text equal to the instructions; click Save → toast `Saved to Your saved prompts`; no agent card named `Sponsor summary` on the Agents page.
  - `Create agent anyway creates it`: … click `Create agent anyway` → toast `Sponsor summary is ready!`.
  - `closing the check keeps the builder as typed`: press Escape on the check dialog → builder still open, `#fName` value `Sponsor summary`.
  - `customizing never asks`: after creating anyway, open the agent's **Customize**, click **Save changes** → toast `Changes saved`, check dialog never shown.
  - `a capability skips the check`: same input plus the Excel toggle → Create agent saves straight away.

- [ ] **Step 2: Run** the spec — Expected: the new tests FAIL.

- [ ] **Step 3: Implement.** Extract the current Create/Save `run` body (after validation) into `const save = async () => {…}`. In `run`: after the name check, `if (!existing && looksLikePrompt(a))` open `modal({ title, sub, actions: [{ label: 'Create agent anyway', run: async () => { await save(); m.close(); } }, { label: 'Save as a prompt instead', primary: true, run: () => { m.close(); openPromptEditor(null, { title: a.name.trim(), text: a.instructions.trim(), agentId: 'lumen' }); } }] })` and `return false` so the builder stays open. Run the check **before** the empty-instructions default is filled in.

- [ ] **Step 4: Run** `npx playwright test e2e/agent-builder-guidance.spec.js` and `npm test` — Expected: all PASS (including `test/ui-wording.test.js`).

- [ ] **Step 5: Update** `intents/15-build-an-agent.md`: new field order, Draft note, the check (rule, buttons, new agents only), Acceptance criteria lines pointing at `test/agent-check.test.js` and the e2e spec, `public/js/agent-check.js` in Source.

- [ ] **Step 6: Commit** `git commit -m "Agent builder: suggest a prompt when an agent is only a task"` (by path).
