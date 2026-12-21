# Lumen UI modules

The browser UI is made of native ES modules. There is no bundler and no build step. `index.html` loads the vendored `marked`, DOMPurify and highlight.js as classic scripts (they set globals), then `<script type="module" src="/js/main.js">`.

## Rules

- Each module imports what it uses by name and exports only what other modules use.
- Modules may import each other in a cycle. That is safe because each module's top level only declares functions and literal constants. Do work at load time only in `main.js` (`boot()`), never in other modules.
- Shared mutable state lives on the `S` object in `state.js`. Don't add module-level `let` that other modules reassign; an imported binding is read-only.
- Inline `onclick="…"` in generated HTML cannot see module scope. Use `data-*` attributes and the delegated click handlers instead.

## Map

| Module | What it holds |
| --- | --- |
| `main.js` | Entry point: `boot`, theme, `saveSettings`, user badge, `bindChrome` (global keys, drag and drop) |
| `router.js` | Hash routing (`route`, `go`, `setNav`) |
| `state.js` | `S`, `ACCESS`, `COLORS`, `EMOJIS`, lookups (`assistantById`, `provider`, `isLive`) |
| `utils.js` | `$`, `$$`, `esc`, `api`, formatting helpers, `toast` |
| `icons.js` | SVG icon paths, `icon`, `hydrateIcons` |
| `markdown.js` | `md()`, the `marked` renderer, DOMPurify hook, `highlight` |
| `menu.js`, `modal.js` | Pop-up menus and dialogs |
| `sidebar.js` | Pinned agents and the chats list |
| `find.js`, `find-match.js` | **Find** (Ctrl+K): the dialog and what picking a row opens; the matching and ranking, kept import-free so `test/find-match.test.js` can load it |
| `composer.js` | Message box: attachments, access level, `/` file picker, suggested next steps |
| `home.js` | Home page, sample packs, Lumen-only badges |
| `chat.js` | Chat page and message rendering (`renderChat`, `msgHTML`, `assistantInner`, `rerenderMsg`) |
| `chat-clicks.js` | `chatClicks`, the chat page's click handler (message actions, file cards, Approve buttons, copy code/table) |
| `file-changes.js` | A reply's file changes (intent 85): the "This reply changed …" line, **Undo** / **Redo** on it and on file cards, the questions before undoing |
| `ado-approvals.js` | Azure DevOps Approve cards (`approvalCard`, `decideApproval`), and the card for running a program of your own skill (`scriptCard`, with its sandbox line) |
| `chat-actions.js` | Save a reply as a file, feedback, quick starts, edit, retry and branch |
| `streaming.js` | `sendMessage`, `joinReply` (a reply running on the server after a refresh or in another tab) and folding the streamed NDJSON reply (`foldEvent`) |
| `notify.js` | Knowing when a reply is ready: the unread count in the tab's title, desktop notifications, watching replies the page isn't following |
| `folder.js` | Project folder picker and files drawer |
| `runs.js` | Guided lifecycle runs, workflow editor, `showDiff` |
| `agents.js` | Agents page and agent builder |
| `skills.js` | Your own skills (intent 101): the skill editor (with Programs: View, Allow this skill to run programs, whether they run in the sandbox here, and the internet sites they may reach), **Your skills**, upload, download and delete |
| `builtin-updates.js` | Built-ins the user changed: the **Update available** mark, the compare dialog, **Restore original** |
| `prompts.js` | Guided tasks (recipes): gallery page, question form (runner), builder and schedules |
| `prompt-lab.js` | Quick prompts: topic tabs under the home message box, Prompt Lab (dialog and page), [blanks] in the message box, saving your own |
| `insights.js` | Insights page |
| `map.js` | Program map page (plan 28): counts by kind, search with the item's card and what depends on it, the columns view, the Gaps tab |
| `briefing.js` | Video briefings (plan 30): the player (`#/briefing`, `renderBriefing`) and a briefing deck's file card buttons (`briefingCardHTML`: Play here, Make a video (MP4) and its progress) |
| `briefing-settings.js` | **Video briefings** in Settings (plan 30): the voice (from `GET /api/briefings/voices`, Automatic by default) and the pronunciation list, saved as `settings.briefing` |
| `onboarding-path.js` | New here? (plan 31, `#/onboarding`, `renderOnboardingPage`): the reading path for a role with Done ticks, quizzes taken one question at a time, the ten-minute version, terms, who to ask; the Home card (`homeCardHTML`) |
| `settings.js` | Settings dialog |
| `backup.js` | **Back up and restore** in Settings › Advanced: download a backup, check and restore one, the note shown after the page reloads |
| `team-library.js` | **Team library** in Settings, the **Shared** badge, **Share with my team**, **Make my own copy** and the "new shared items" note (intent 80) |
| `connections.js` | SharePoint & Microsoft 365 (WorkIQ) and Azure DevOps connection dialogs |
| `onboarding.js` | First-run onboarding |
