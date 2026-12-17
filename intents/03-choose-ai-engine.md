# 03 — Choose and check the AI engine (Claude Code / GitHub Copilot CLI)

## Intent
As a user whose organisation already deploys Claude Code or the GitHub Copilot CLI, I want Lumen to find the AI tool
installed on my computer, tell me whether it is ready, and let me switch between them, so that I can chat without API
keys or new accounts.

## Where
- Welcome step 2 **Choose your AI engine** ([01](01-get-started.md)).
- **Settings › AI engine** (option cards) with **Check again**.
- Sidebar user card: `<engine> · Ready` / `Not set up` with a green or red dot.

## Inputs & controls
| Control | Effect |
|---|---|
| Engine card (**Claude** 🟣, **GitHub Copilot** 🐙, any other 🔌) | Selects the engine; **Save** stores `providerId`. |
| **Check again** | Re-detects every engine now (`/api/status?refresh=1`) and refreshes the cards and the sidebar. |
| Environment `CLAUDE_CLI_PATH` / `COPILOT_CLI_PATH` | Point at a specific CLI binary. |

## Behaviour (as implemented)
- **Pluggable** (a developer fact, kept in `providers/README.md`, not shown in Settings, which says "Lumen uses an AI
  tool installed on this computer. Choose the one to use by default."): `providers/index.js` loads every `providers/*.js` (except `index.js`) that exports an `id` and `run`;
  dropping in a file adds an engine to the cards. Shipped: `claude-cli` (**Claude**, "Anthropic · Claude Code")
  and `copilot-cli` (**GitHub Copilot**, "GitHub · Copilot"). The default setting is `claude-cli`. Text the cards and
  replies show never says "CLI", "session" or "token".
- **Finding the CLI** (`lib/cli-bin.js` `resolve`): the env override, then well-known locations (Claude:
  `~/.local/bin/claude(.exe)`, `%APPDATA%\npm\claude.cmd`, `/usr/local/bin`, `/opt/homebrew/bin`; Copilot: the WinGet
  link, `%LOCALAPPDATA%\GitHubCopilotCLI\copilot.exe`, `%APPDATA%\npm\copilot.cmd`, …), then `where.exe`/`which`,
  preferring an `.exe` over a `.cmd` shim. npm shims are unwrapped to `node <entry.js>`; see
  [61](61-local-and-private.md) for the no-shell rule.
- **Detection** (`detect`): runs `--version` (15 s timeout). A card shows **Installed** with vendor and version, or
  **Not set up** with one plain sentence ([95](95-plain-language-settings.md)): "GitHub Copilot isn't set up on this
  computer yet. You, or your IT team, can set it up in a few minutes." The engine's `detect()` returns `problem`
  (`missing` | `old` | `signedOut` | `other`), `steps` (`[{ text, command? }]`) and still its own `message`; the page
  writes the sentence from `problem` (an engine that gives only `message` shows it as before) and, under **How to set
  this up**, draws the steps as a numbered list with a **Copy** button beside each command and **Copy these steps for
  my IT team** (the steps as plain numbered text). Commands are not visible until the steps are opened. Copilot below
  1.0 is `old` with the step `copilot update`. The welcome's engine step uses the same cards (`engineCards`).
  The server checks once at start; the list is kept, and one older than 60 s is still returned at once and refreshed
  behind. Callers share one check. The page asks for the list separately from the first paint and shows "Checking…"
  until it arrives ([91](91-faster-start.md)).
- **Welcome** pre-selects the first available engine when the saved one is not available.
- **Sending without a ready engine** (`submit`): Settings opens scrolled to **AI engine** and a toast says
  **Connect an AI engine first**; nothing is sent.
- **Switching**: `PUT /api/settings` refuses an unknown `providerId` ("Unknown provider …"); switching engine resets the
  response mode to `default` ([06](06-control-access-and-response-mode.md)). Each message is sent with the current
  engine, so an open chat can continue on another engine. Only the engine that answered last keeps its session id
  (`conv.sessions` holds one entry): the others missed that turn, so switching back to one replays the stored chat as
  text (`replayPlan`, `replayText`), as for an engine with no session yet: the last 12 messages in full (fewer, never
  under 4, when they pass about 24,000 characters), and for a longer chat a list of the files used earlier and an
  AI-written summary of the rest, written with the engine's `complete` and kept on the chat
  ([82](82-long-chat-memory.md)). Replayed user messages name the files that
  were attached to them (`[Attached files: "…"]`), relative to the project folder or in full for a file in another of
  the chat's folders, as the engine saw them. Each reply records its `providerId`.
- **Conversation memory**: Claude resumes its session (`--resume`). Copilot gets a Lumen-chosen session UUID with
  `--session-id`, or `--resume=<id>` on CLIs whose help has no `--session-id` (`sessionArgs`, checked against
  `--no-auto-update --help`); a new chat's UUID is kept only when Copilot finished the turn without an error, so a
  failed first turn doesn't leave the chat pointing at an empty conversation. Copilot has no system-prompt flag, so the
  agent's instructions open the first message of a session and are re-sent only when they change.
- **Lost conversations**: Claude keeps its sessions per folder and deletes old ones (30 days by default). When
  `--resume` reports "No conversation found", the provider emits `session_lost`; `runTurn` forgets the session and, if
  nothing of the reply was shown yet, runs the turn once more from the replayed history. Otherwise (or when the retry
  is lost too) the reply says "Lumen couldn't pick up this chat where it left off. Send your message again…".
- **Options checks**: each provider reads `--help` once (Claude: for `--append-system-prompt-file`; Copilot: for
  `--session-id`); a failed read is not kept and is tried again on the next turn. Stop pressed during the check means
  the engine is never started.
- **Long instructions** (Claude): when the engine lists `--append-system-prompt-file`, the system prompt is written to
  a temporary file (`<os temp>/lumen-instructions-<uuid>.md`, owner-only) that is removed when the turn ends or the
  engine fails to start; older versions get `--append-system-prompt` inline. If the command line would still be too
  long for the operating system (`cli-bin.tooLong`: 32,767 characters on Windows, 128 KB per argument elsewhere) the
  engine isn't started and the reply says "This chat's instructions are too long for Claude to start. Remove some
  skills…".
- **Engine output** is decoded as a UTF-8 stream (a character split between two chunks stays intact) and a last line
  without a line break is still read. Copilot events with missing or odd fields are skipped, not fatal. An engine that
  exits before reading a long prompt, or is stopped then, is reported once and never stops Lumen.
- **Stop** ends the engine; on macOS and Linux also the programs it started (npm's Copilot loader runs the real
  program as a child), which Windows does by itself (`cli-bin.stop`).
- **Helper calls** (chat titles, **Draft it**) use the engine's `complete`: Claude `-p --model haiku --tools ""
  --mcp-config '{"mcpServers":{}}' --strict-mcp-config --no-session-persistence` (60 s cap), so none of the person's
  own MCP servers load; Copilot with no tools (90 s cap).
- **Errors** are sorted into plain causes by `classifyError` (`public/js/engine-text.js`), shown on the reply's error
  card as one sentence and one next step: "You're signed out of <engine>." (Open Settings and choose Check again),
  "Your account can't use <engine> on this computer." (ask IT), "The usage limit … was reached, or it is busy." (try in a
  few minutes), "Lumen couldn't reach the internet.", "<engine> could not be started." and "<engine> stopped
  unexpectedly.". The engine's own words stay under **Show details**; text that fits none of these is shown as it is.
  The Copilot provider still prefixes sign-in, subscription/policy and usage-limit messages with a plain first sentence.

## Outputs
- `settings.providerId`; engine status on the cards and the sidebar card.
- The engine named in every message box ([61](61-local-and-private.md), boundary note).

## Acceptance criteria
- Newer Copilot CLIs get `--session-id`; older ones get `--resume=<id>`, which also starts a new session; unknown help
  text falls back to `--resume=<id>` (`test/copilot-session.test.js` › newer Copilot CLIs get --session-id,
  › older Copilot CLIs (no --session-id) get --resume=<id>, which also starts a new session,
  › unknown help text falls back to --resume=<id>).
- A CLI started without a shell receives its arguments untouched (`test/security.test.js` › without a shell, arguments
  pass through untouched).
- `PUT /api/settings` with an unknown `providerId` returns 400; `POST /api/chat` with one returns 400.
- Starting, feeding, reading and stopping the engines is checked against a stand-in engine
  (`test/provider-process.test.js`): an engine that exits before reading a long prompt, Stop during start-up and during
  the options check, split UTF-8 characters, the instructions file and the too-long message, a failed options check
  tried again, a lost conversation, one error for a missing folder, Copilot keeping a new chat's id only on success,
  odd Copilot events, helper calls with no MCP servers, and engine texts without "CLI", "session" or "token".
- A lost conversation is retried once from the history only when nothing was shown, only one engine keeps its
  session, and replayed history names attached files (`test/chat-runtime.test.js`).
- With no engine available, pressing Send opens Settings at **AI engine** and sends nothing.

## Limits
- Copilot conversation memory via `--resume=<id>` is not verified end to end (only up to Copilot's subscription check,
  per `providers/README.md`).
- Copilot reports no cost or model, so replies show only the duration.
- `providers/recorder.js` (record/replay) is for filming the demo videos and is active only with `LUMEN_RECORD` /
  `LUMEN_REPLAY`; in replay every engine reports ready.

## Source
`providers/index.js` (`status`, `cached`, `get`); `providers/claude-cli.js` (`detect`, `run`, `complete`, `ACCESS_TOOLS`,
`buildArgs`, `claudeHelp`); `providers/copilot-cli.js` (`detect`, `run`, `complete`, `sessionArgs`, `runHelp`,
`lineReader`, `friendlyError`); `providers/README.md`; `lib/cli-bin.js` (`resolve`, `command`, `tooLong`, `stop`); `lib/server/routes/core.js`, `lib/server/chat.js`, `lib/server/exports.js` (`GET /api/status`, `PUT /api/settings`, `runTurn`,
`replayPlan`, `replayText`, `ensureSummary`, `autoTitle`, `draftAssistant`); `public/js/settings.js`, `public/js/onboarding.js`, `public/js/main.js`, `public/js/composer.js`, `public/js/chat.js` (`errorCard`), `public/js/engine-card.js` (`engineCards`), `public/js/engine-text.js`
(`problemSentence`, `stepsText`, `classifyError`) (`providerCards`, `openSettings`, `openOnboarding`, `renderUser`, `submit`).
