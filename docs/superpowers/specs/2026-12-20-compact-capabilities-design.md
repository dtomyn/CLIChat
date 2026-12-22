# Compact Capabilities list — short design

Date: 2026-12-20 · Status: approved in chat ("yes, make the capabilities list shorter")

## Intent
Moving **Capabilities** up the agent form (agent builder guidance) put 22 tall cards between Instructions and the rest
of the form. Plan 32 (your own skills) will add more. Make the list short and scannable so the rest of the form stays
in reach, and so Draft it's picks are visible without scrolling.

## Goals / non-goals
- Goals: compact rows; switched-on capabilities listed first; a search box once the list is long.
- Non-goals: changing the Settings/connection toggles that share the `.option-card.skill-toggle` style; changing what a
  capability does; grouping skills into categories.

## Approaches
- (A) Compact rows in a scrolling box, switched-on first, search — **picked**: keeps every capability one click away
  and fits any number of skills.
- (B) Show only switched-on capabilities plus an "Add capability" picker — rejected: hides what's available, which
  works against the goal that people see and choose capabilities themselves.
- (C) Collapse the whole section — rejected: the old `<details>` problem again; people miss it.

## Design
1. **Rows:** icon, title and switch on one line; the description on a second line cut to one line with "…", full text
   on hover (`title`). Each row has `aria-pressed` so its on/off state is announced. Style scoped with a `compact`
   class so Settings toggles are unchanged.
2. **Order:** switched-on first, then the rest alphabetically, both by title. Order is set when the form opens and
   again after Draft it — **not** on each click (rows must not jump under the pointer).
3. **Box:** the list scrolls inside a box about 320px tall.
4. **Count:** the label reads "Capabilities · 2 on" (hidden when none are on).
5. **Search:** shown when there are more than 10 capabilities; filters rows by title or description as you type
   (case-insensitive); "No capabilities match." when nothing does. Escape in the box clears it (does not close the form).
6. **Tests:** pure helpers `orderSkills(skills, onIds)` and `skillMatches(skill, query)` in `public/js/agent-check.js`
   with unit tests; e2e for order, count, search and the Draft it re-order; update intent 15.
