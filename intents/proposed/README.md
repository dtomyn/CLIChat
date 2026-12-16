# Proposed intents

Nineteen improvements to Lumen that are **not built yet**, one file each. They come from a review of the app on
2026-12-16 (the intent files' *Limits* sections, the code, and a click-through of a scratch copy with the test engine).
Each file is written so that someone who has not seen that review can build the change from the file alone.

Numbers 75 to 96 (88 to 90 are not used) continue the numbering in [`intents/`](../README.md) and are provisional:
when a change ships, move its file up one folder, rewrite it as implemented (**Behaviour (as implemented)**,
**Limits**, **Source**) and add it to the index there.

## Shape of each file

| Section | What it holds |
|---|---|
| **Intent** | The goal in user terms. |
| **Today** | How the app behaves now, with the files and functions that do it. Checked against the code on 2026-12-16. |
| **Where** | The screen or control that would serve the intent. |
| **Inputs & controls** | What the user can set. |
| **Behaviour (proposed)** | The rules to build. |
| **Outputs** | What the user sees or gets, and what is stored. |
| **Acceptance criteria** | Testable statements. |
| **Build notes** | A suggested order of work and the tests to add. |
| **Open questions** | Decisions for the owner. Each has a recommended answer, so the work is not blocked. |
| **Touches** | Files expected to change. |

**Today** and **Build notes** are additions to the shape the main README asks for, so the files stand alone.

## Ground rules for every change

These are the project's standing rules (from `CLAUDE.md` and `docs/plans/README.md`), repeated here so the files can
be used elsewhere:

- **No new npm packages** without asking the owner. `exceljs`, `jszip` and `fast-xml-parser` are available.
- **No new listening ports.** Everything goes through the one server on `127.0.0.1`.
- **Keep the stack.** Vanilla JS ES modules in `public/js/`, one CSS file (`public/app.css`), a zero-framework server
  (`server.js` is the HTTP shell; each API area is a file in `lib/server/routes/`). No build step.
- **Write for business users.** Labels, toasts and errors use plain language. Never "CLI", "session" or "token".
- **New stored fields must tolerate older JSON files that lack them.** Data lives under `data/` through `lib/store.js`.
- **Every new API route stays behind `allowedRequest()`** in `server.js` (it covers every `/api/` path) and reads
  JSON bodies with `json()` from `lib/server/http-util.js`.
- **Facts are computed in code and cite their source.** The AI writes only labelled narrative.
- **Update the matching intent file** in `intents/` when behaviour changes. Each file below names the ones it affects.

## How to verify

```bash
node --check <file.js>                 # syntax check for every changed JS file (no linter is configured)
npm test                               # unit and tool tests (node --test test/*.test.js)
npm run test:e2e                       # Playwright on a throw-away server (port 4391, data in %TEMP%/lumen-e2e)
```

For a look in the browser, use the `lumen-scratch` launch configuration (`e2e/start-server.js`): it has throw-away
data and a stand-in "Test engine", so the real `data/` folder is untouched. A test must set `LUMEN_DATA` to a temporary
folder before it loads `lib/store.js` (the store refuses otherwise).

## Index

Sizes: **S** under half a session, **M** about one session, **L** more than one.

### Finding the right thing
| # | Intent | Size | Needs first |
|---|---|---|---|
| 75 | [Find anything from one search box](75-find-anything.md) | M | none (84 adds whole-chat search) |
| 76 | [A tidier agent catalogue](76-agent-catalogue.md) | S–M | none |
| 77 | [A simpler workflow builder](77-simple-workflow-builder.md) | M–L | none |

### Not losing work
| # | Intent | Size | Needs first |
|---|---|---|---|
| 78 | [Trash and undo for chats](78-chat-trash.md) | S | none |
| 79 | [Back up and restore Lumen](79-backup-and-restore.md) | M | none |
| 80 | [A shared team library](80-shared-team-library.md) | M | 79 helps (shared item checks) |
| 81 | [Update built-in content without losing mine](81-update-built-ins.md) | M | none |

### Better chats
| # | Intent | Size | Needs first |
|---|---|---|---|
| 82 | [Keep the thread in long chats](82-long-chat-memory.md) | M | none |
| 83 | [See a running reply after a refresh, and know when it is ready](83-background-replies-and-notify.md) | M | none |
| 84 | [Search inside chats](84-search-inside-chats.md) | S–M | none |
| 85 | [Undo a reply's file changes](85-undo-file-changes.md) | M | none |

### Trust
| # | Intent | Size | Needs first |
|---|---|---|---|
| 86 | [Load nothing from the internet to show the page](86-local-fonts.md) | S | none |
| 87 | [Turn the web off](87-no-web-switch.md) | S | none |

### Quick wins
| # | Intent | Size | Needs first |
|---|---|---|---|
| 91 | [Show the page before the engine check finishes](91-faster-start.md) | S | none |
| 92 | [Change a schedule without recreating it](92-edit-schedules.md) | S | none |
| 93 | [Run the welcome again](93-rerun-welcome.md) | S | none |
| 94 | [Say why a file could not be attached](94-clearer-attach-errors.md) | S | none |
| 95 | [Settings in plain language](95-plain-language-settings.md) | S | none |
| 96 | [Tests for the main chat paths](96-chat-path-tests.md) | M | none (do it before 82, 83 and 85) |

## Suggested order

1. **96** first: it adds the tests that protect the chat paths the other changes touch.
2. The quick wins and small trust fixes: **86, 91, 94, 95, 93, 92, 87**.
3. Finding things: **76**, then **75**, then **84**.
4. Not losing work: **78**, **81**, **79**, then **80**.
5. Chats: **83**, **82**, **85**.
6. The larger piece when there is room: **77**.

## One correction to the review

The review said existing installs only get new agents and prompts through **Restore defaults**. That is only half
right. Built-ins that are **new** in a later version are added at start-up already (`collection` and
`folderCollection` in `lib/store.js`). What is not picked up is a **change** to a built-in that an install already
has. [81](81-update-built-ins.md) is written for that narrower gap.
