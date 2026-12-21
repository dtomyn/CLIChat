# Compact Capabilities List Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the agent form's Capabilities list compact, switched-on first, with a search box.

**Architecture:** Two pure helpers in `public/js/agent-check.js`; `openAssistantBuilder` in `public/js/agents.js` renders rows through one `skillRowsHTML()` it can call again after Draft it; CSS scoped under `.skill-list`.

**Tech Stack:** Vanilla ES modules, `node --test`, Playwright on `lumen-scratch`.

**Spec:** `docs/superpowers/specs/2026-12-20-compact-capabilities-design.md`

## Global Constraints
- Settings and connection toggles (`settings.js`, `connections.js`) must look unchanged: new CSS only under `.skill-list` / `.option-card.compact`.
- Copy: `Capabilities · N on`, `Search capabilities`, `No capabilities match.`
- Search appears only when there are more than 10 capabilities. Re-order only on open and after Draft it.

## Review Focus
1. Clicking a row must not move it (Task 2 e2e: the clicked row keeps its index).
2. Search, then toggle a filtered row, then clear: the toggle state survives (Task 2 e2e).
3. Escape in the search box clears it and leaves the form open (Task 2 e2e).
4. Skills with no description don't break search or rendering (Task 1 unit).
5. Settings toggles keep their full-size look (Task 2: CSS scoped; checked by eye on the test server).

---

### Task 1: Helpers
**Files:** Modify `public/js/agent-check.js`; Test `test/agent-check.test.js`
**Produces:** `orderSkills(skills: {id,title}[], onIds: string[]) => same objects, on first then rest, each alphabetical by title (locale, base sensitivity)`; `skillMatches(skill: {title, description?}, query: string) => boolean` (trimmed, case-insensitive substring of title or description; empty query → true).

- [ ] Write failing tests: order puts `['b']` first among `[{id:'a',title:'Alpha'},{id:'b',title:'Zed'},{id:'c',title:'beta'}]` → ids `['b','a','c']`; with no on ids → `['a','c','b']`; `skillMatches({title:'Excel workbooks'}, '  EXCEL ')` true; matches description; `skillMatches({title:'X'}, 'zzz')` false; empty query true; missing description OK.
- [ ] Run `node --test test/agent-check.test.js` → new tests FAIL. Implement. Run → PASS. Commit.

### Task 2: Compact list in the form
**Files:** Modify `public/js/agents.js`, `public/app.css`, `intents/15-build-an-agent.md`; Test `e2e/agent-builder-guidance.spec.js`
**Consumes:** `orderSkills`, `skillMatches`.

- [ ] Write failing e2e tests:
  - `capabilities are compact rows, switched-on first`: Customize a built-in agent that has skills (pick one from `agents/*.json` with ≥1 skill); the first `[data-toggle-skill]` rows are its skills; label contains `· N on`; `#fSkills` box height ≤ 340px.
  - `clicking a row does not move it`: in a new agent, the 5th row's `data-toggle-skill` is unchanged after clicking it; it gets `aria-pressed="true"`; label shows `· 1 on`.
  - `search filters, keeps choices, and Escape clears it`: type `excel` in `#fSkillSearch` → only rows matching visible; click Excel; type `zzz` → `No capabilities match.` visible; press Escape → search empty, all rows visible, form still open, Excel still `active`.
  - `Draft it puts its picks first`: after Draft it (fake returns `excel`), the first row is `excel`.
- [ ] Run spec → new tests FAIL.
- [ ] Implement: `#fSkillSearch` input (`aria-label="Search capabilities"`, only when `S.skills.length > 10`), `#fSkillsEmpty` message, label count span `#fSkillsCount`; rows get class `compact`, `title` = description, `aria-pressed`; toggling updates count and `aria-pressed` without re-rendering; Draft it re-renders rows via `skillRowsHTML()` and re-applies the current search; Escape on the search box with text clears it and `stopPropagation()` so the modal stays open.
- [ ] CSS: `.skill-list { max-height: 320px; overflow: auto; gap: 6px; padding-right: 4px }`, compact row padding ~8px 10px, icon 28px, title one line, description one line with ellipsis.
- [ ] Run spec + `e2e/agent-search.spec.js` + `npm test` → PASS. Update intent 15 (Capabilities row). Commit.
