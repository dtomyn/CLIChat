# Agent builder guidance — short design

Date: 2026-12-20 · Status: approved

## Intent
People creating an agent in **Agents › Create agent** often write what is really a one-off prompt, miss the
**Capabilities** switches (buried below the starters), and can't tell which skills **Draft it** switched on. Guide them
without blocking them: point out "this looks like a prompt", make capability choice visible, and order the form by what
matters.

## Goals
- Warn when a new agent looks like a one-off prompt; always allow creating the agent anyway.
- Make it obvious that capabilities are the user's choice, including after **Draft it**.
- Order the form: what the agent does first, how it looks last.

## Non-goals / anti-goals
- No AI judgement at save time (slow, needs an engine, inconsistent).
- Never blocks saving; never fires on **Save changes** for an existing agent.
- No second prompt form: reuse the existing **Save a prompt** dialog.

## Approaches considered
- **Prompt detection:** (A) simple rules in code at **Create agent** — picked: instant, free, predictable; (B) ask the
  AI like Draft it — rejected for cost, latency and inconsistency.
- **"Save as a prompt instead":** (A) open the existing `openPromptEditor` prefilled — picked (precedent: its "Make it
  a guided task instead" action); (B) save silently — rejected, skips the chance to fix wording; (C) a new form —
  rejected, duplicates and drifts.

## Design
1. **Rule** (`looksLikePrompt(agent)`, pure function, new agents only), true when all hold:
   no skills; `access` is `''` (Use my default); no non-blank starters; instructions trimmed are ≤ 300 characters and
   start with a task verb (summarize, summarise, write, turn, draft, create, list, rewrite, translate, explain, review,
   generate, make, convert, extract, give, compare, prepare, outline — case-insensitive, optional leading "please").
   Empty instructions do not count as a prompt (they get the default persona text).
2. **Dialog** on **Create agent** when the rule fires: title "This looks like a one-off prompt", text "Prompts are
   quicker to reuse from the prompt gallery. You can still make it an agent." Buttons: **Save as a prompt instead**
   (primary) → close the builder, open `openPromptEditor(null, { title: name, text: instructions, agentId: 'lumen' })`;
   **Create agent anyway** → save as today.
3. **Draft it note** under the Capabilities label: "Lumen switched on: X, Y. Change them below." or "Lumen didn't
   switch any on. Add any it needs below." Hidden until Draft it runs.
4. **Field order:** Name · Description · Instructions · Capabilities · File access (always visible, not in a
   collapsed `details`) · Starter prompts · Icon · Color · Category. Describe/Draft it box stays at the top.
5. **Tests & docs:** unit tests for the rule; Playwright on `lumen-scratch` for both dialog buttons and the Draft note
   if the fake engine supports draft; update `intents/15-build-an-agent.md`.

## Constraints
Vanilla JS, no new dependencies, plain business-user language (no "CLI", "session", "token"). Plan 32 (user skills)
will add more switches to Capabilities; nothing here should assume a fixed skill list.

## Left to the builder
Where the pure rule lives (a small module importable by both the UI and `node --test`), exact CSS for the note.
