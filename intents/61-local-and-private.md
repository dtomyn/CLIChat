# 61 — Keep everything local and safe

## Intent
As a user in an organisation with data rules, I want Lumen to run only on my computer, keep my chats and settings in
a local folder, protect stored credentials, never run shell commands, and say plainly that it is not Microsoft 365
Copilot, so that I know where my information goes and what the AI can and cannot do.

## Where
Built into the server and the UI; visible as the boundary note under every message box, the **Not Microsoft 365
Copilot** card in the welcome, and the **Lumen only** badges.

## Inputs & controls
- `PORT` (default `4317`), `LUMEN_DATA` (data folder), `CLAUDE_CLI_PATH` / `COPILOT_CLI_PATH`.
- Delete the `data/` folder to reset Lumen.
- **What can Lumen do?** ([06](06-control-access-and-response-mode.md)) is the only permission control; there is no
  shell option.

## Behaviour (as implemented)
- **No outside requests to draw the page** ([86](86-local-fonts.md)): no fonts or scripts come from other sites, and the
  security header allows only Lumen itself for styles and fonts.
- **Local only**: the server listens on `127.0.0.1`. Every request must have a `Host` of `localhost` or `127.0.0.1`
  (any port), which stops DNS rebinding. API calls from a browser page must come from the same origin (`Origin`
  equal to `http://<host>`, `Sec-Fetch-Site` `same-origin` or `none`), so other web pages, including other localhost
  ports, can't drive the API; requests without these headers (tests, curl) are allowed. Anything else gets 403. The
  check and the router use the same parsed path, and only `/path` request targets are accepted: `//other/api/…`,
  `/\other/api/…` and `http://other/api/…` get 400, since they parse to an `/api/` path without starting with it.
  A JSON request body must be sent as `application/json` (else 415), which another page can't do without a CORS
  preflight that Lumen never allows.
- **Response headers**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and
  a CSP: scripts only from Lumen plus the one inline theme script by hash (hashed with its line breaks as LF, the way
  the browser parses it, so a Windows checkout with CRLF still runs it), images only from Lumen/`data:`/`blob:` (so a
  reply can't leak data through an external image), `connect-src 'self'`, `object-src 'none'`, `base-uri 'none'`,
  `form-action 'none'` (a form smuggled into a reply can't POST to the API, e.g. `/api/reset`), `frame-ancestors
  'none'`. Static files are served only from `public/` (path traversal returns 404).
- **Replies are sanitised** (`md`): DOMPurify with no `data-*` attributes except the two copy buttons, no `id`, `name`,
  `form` or `formaction` attributes, and no `form`, `textarea`, `select`, `option` or `style` tags, so a reply can't
  fake Lumen's Apply, open-file or send controls; links open in a new tab with `noopener noreferrer`.
- **Data folder** (`lib/store.js`): `data/` (or `LUMEN_DATA`) holds plain JSON: `settings.json`, `agents/<id>.json` (one file per agent),
  `recipes.json`, `pipelines.json`, `schedules.json`, `conversations/<id>.json`, `runs/<id>.json`, plus
  `secrets/`, the Azure DevOps change sets (`ado-pending/<chat>/`) and audit log `ado-audit.jsonl`
  ([39](39-approve-ado-changes.md)).
  Writes go to a temp file and are renamed, with retries for Windows file locks. Feedback and **Insights** are computed
  from these files and never sent anywhere ([19](19-see-usage-insights.md)).
- **Secrets** (`lib/secrets.js`): the Azure DevOps personal access token is encrypted with Windows DPAPI for the
  current Windows user (`ConvertTo-SecureString` / `ConvertFrom-SecureString`) in `data/secrets/<name>.dpapi`, passed
  to PowerShell on stdin, never on a command line, never in `settings.json`, never returned by the API (only
  `hasPat`), and never given to the AI: the tool configuration on the CLI command line holds no credentials, and
  exported VS Code files hold none ([37](37-connect-azure-devops.md)). Saving a token is Windows-only.
- **Windows PowerShell** (`lib/windows-powershell.js`): every `powershell.exe` Lumen starts (the token above, Excel
  recalculation, Microsoft Project conversion, the Work IQ sign-in window) gets its own module path
  (`windowsPowerShellEnv` leaves out `PSModulePath`). Started from PowerShell 7, Lumen would otherwise pass on
  PowerShell 7's module path, and Windows PowerShell's built-in commands such as `ConvertTo-SecureString` fail to load.
- **No shell**: the API accepts only `chat`, `read`, `edit` (`cleanAccess`); the providers' `full` level is never
  reachable. Claude gets an explicit tool list without `Bash` (`--tools`), file tools allowed only inside the chat's
  folder and Lumen's skills folder (`--allowedTools` rules such as `Read(//c/Users/sam/Plans/**)`, never a bare
  `Read` or `Edit`; [06](06-control-access-and-response-mode.md)) and only Lumen's MCP servers
  (`--strict-mcp-config`; helper calls get an empty `--mcp-config` with it, so none of the person's own servers load);
  Copilot runs with `--deny-tool=shell` and `--disable-builtin-mcps`.
- **Long instructions** go to Claude in a temporary file readable only by the current user
  (`<os temp>/lumen-instructions-<random>.md`), removed when the turn ends.
- **Files a reply names** are kept (file cards, "See changes") only when the path, as written, is inside the chat's
  folder; this is decided before the disk is looked at, so a `\\server\share\…` path an AI reply names is never
  opened (Windows would connect, and sign in, to that server).
- **CLIs launched without a shell** (`lib/cli-bin.js`): executables are spawned directly and npm `.cmd` shims are
  unwrapped to `node <entry.js>`. Only when a shim can't be unwrapped does it run through `cmd.exe`, and then every
  argument is quoted and caret-escaped twice and line breaks are flattened, so text in system prompts, file names or
  MCP JSON can't run other commands. Prompts go to the CLI on stdin.
- **Project-folder boundary**: pinned files, lifecycle sources, diffs and file status are accepted only if their real
  path (links resolved) is inside the chat's folder (`workspaceFile`). Lumen's Office tools resolve the nearest
  existing folder through links and junctions and check "save as" targets, so writes can't escape the project folder.
  A chat may also use **other folders** the person adds ([02](02-choose-notebook-folder.md)); each gets exactly the
  project folder's checks (`folderFile`, `OFFICE_MCP_FOLDERS`, Claude's `--add-dir` with scoped rules, Copilot's
  `--add-dir`). A whole drive or share can't be added, so "anywhere on the computer" stays closed, and the list is
  always the server's own (stored on the chat and in Settings), never one an AI reply or a request names, for a turn or
  for the file check (`/api/file-status` works the folders out from the chat).
  The project folder itself can't be a whole drive or share either (`workspaceProblem`: "Choose a folder, not a whole
  drive."): not the default notebook in Settings, a chat's folder (changed, or named by a message), a schedule's or a
  workflow run's, and the folder picker refuses one. The path is judged as written, so a share is never looked up. A
  whole drive saved before this rule still loads, but no reply, branch or scheduled run uses it: the chat asks for a
  folder, and Settings falls back to the default notebook ([02](02-choose-notebook-folder.md)).
  Excel recalculation doubles all single and typographic quotes in the PowerShell file path.
- **Opening files** (`/api/folder/open`): only paths inside the folder; only document types on an allowlist (`OPENABLE`:
  Office, PDF, text, Markdown, JSON, XML, YAML, `.mpp`, `.vtt`, images, HTML, …) open in their app. Anything else
  (programs, scripts, shortcuts, macro-enabled files) is shown in its folder instead, because the AI can write files.
- **Uploads** (`/api/upload`): saved to `Attachments/` with unsafe characters replaced; an existing file is never
  replaced (`wx`, then `name (2).ext` …). Request bodies are capped at 25 MB (413 "That is too large…"); a body that
  isn't valid JSON, or isn't a JSON object, gets 400.
- **Paths are checked as written first** (`workspaceFile`, `/api/folder/open`): a path outside the folder, such as a
  `\\server\share` path an AI reply names, is refused before the disk is looked at, because looking it up would make
  Windows connect and sign in to that server.
- **Saved data** (`lib/store.js`): a write never replaces a data file it couldn't read (locked, cut short or
  hand-edited); it fails and leaves the file. At start-up a locked file is left alone, and one that isn't valid JSON is
  kept as `<file>.unreadable-<time>` before its defaults are written again.
- **Closing Lumen** (Ctrl+C, closing the window): replies in progress are stopped and saved as far as they got, then
  Lumen exits (at most 5 seconds; a second Ctrl+C exits at once). Starting Lumen while it already runs says so instead
  of showing an error trace.
- **Boundary note** (`boundaryNote`): every message box shows 🛡 "You're in **Lumen**, powered by <engine>. This isn't
  Microsoft 365 Copilot." with the tooltip "Lumen sends your messages and files to <engine> through <vendor>. Microsoft
  365 Copilot's data protections don't apply here." Features that won't exist in Copilot carry a **Lumen only** badge.

## Outputs
- Everything Lumen stores is in `data/` and the project folder; nothing is stored in the browser except the theme
  choice ([01](01-get-started.md)).

## Acceptance criteria
- A `.cmd` shim run through `cmd.exe` gets every argument intact and runs nothing else (`test/security.test.js` › a
  .cmd shim run through cmd.exe gets every argument intact and runs nothing else; › without a shell, arguments pass
  through untouched).
- Office tools refuse to write through a link that points outside the project folder (`test/security.test.js` ›
  Office tools refuse to write through a link that points outside the project folder), and finding a file by name
  never follows a link out of it (› The forgiving file-name lookup never finds files through a link out of the
  folder, and refuses ambiguous names). The Azure DevOps backlog export and knowledge publishing apply the same check
  (`tools/confine.js`).
- Pinned files outside the folder are never sent (`test/lifecycle-context.test.js` › pinned context persists,
  activates skills and ignores removed and outside files).
- The connection API never returns a secret, and a token round-trips through DPAPI (`test/ado-integration.test.js` ›
  connection settings: cloud addresses are normalised, on-premises refused, no secret returned;
  `test/ado-units.test.js` › secrets round-trip through DPAPI on Windows), also when Lumen was started from PowerShell 7
  (`test/windows-powershell.test.js` › the access key is still kept when Lumen was started from PowerShell 7; › every
  place Lumen starts Windows PowerShell gives it its own module path).
- An API request with a foreign `Origin`, a cross-site `Sec-Fetch-Site` or a `Host` other than localhost/127.0.0.1
  gets 403, and a target that only parses to `/api/` gets 400 (`test/request-guard.test.js` › another site cannot
  reach the API through a path that only parses to /api/; › a Host header with a port out of range is answered and
  Lumen keeps running; › request bodies: bad JSON is 400, not JSON is 415, too large is 413).
- A path outside the folder is refused before the disk is looked at (`test/security.test.js` › a file path outside the
  project folder is refused before the disk is looked at).
- A data file that can't be read is never replaced (`test/store.test.js`).
- `access: 'full'` sent to any endpoint is never stored.
- Claude never gets a bare file tool in `--allowedTools`, only rules for the chat's folder and the skills folder
  (`test/claude-args.test.js`); helper calls load no MCP servers (`test/provider-process.test.js` › helper
  completions: Claude runs with no tools and none of the person's own tool servers).
- A file a reply names outside the chat's folder, including a `\\server\share` path, is never stored or looked at
  (`test/chat-runtime.test.js` › files a reply names are kept only when they are inside the chat's folder).
- No project folder is ever a whole drive or share, through any route, and one saved before never reaches the AI
  engine (`test/notebook-drive.test.js`); the folder picker refuses one (`e2e/notebook-drive.spec.js`).

## Decisions
- **Say it isn't Copilot**: Lumen copies Microsoft 365 Copilot's look on purpose, so every message box names the real
  engine to stop people pasting content they'd only trust to Copilot's data protections.
- **Engines over API keys**: Lumen drives CLIs the organisation already deploys, so it stores no AI keys at all.

## Limits
- Messages and files the AI reads are sent to the chosen engine's cloud service (Anthropic or GitHub); "local" means
  the app, its data and its tools, not the model.
- Web search and web fetch are available in every access level unless the web is turned off in Settings or for a chat
  ([87](87-no-web-switch.md)); it does not stop the engine's cloud service receiving the conversation.
- Claude's own file tools are allowed by Claude Code's permission rules for the chat's folder (checked by Claude Code,
  not Lumen; symlinks are Claude Code's to resolve); Copilot's (`view`/`edit`) follow Copilot's own path rules. Lumen's
  folder checks cover its API and Office tools.
- `data/` is not encrypted apart from `secrets/`; chats are plain JSON readable by the Windows user.

## Source
`server.js`, `lib/server/workspace.js`, `lib/server/folders.js`, `lib/server/http-util.js`, `lib/server/routes/files.js`, `lib/server/routes/connections.js` (`HOST`, `allowedRequest`, `SECURITY_HEADERS`, `CSP`, `INLINE_HASHES`, `cleanAccess`, `workspaceFile`,
`inside`, `OPENABLE`, `openPath`, `readBody`, `/api/upload`, `/api/folder/open`, `/api/connections/ado`);
`public/js/markdown.js`, `public/js/composer.js`, `public/js/home.js`, `public/js/onboarding.js` (`md`, DOMPurify hook, `boundaryNote`, `lumenOnlyBadge`, `openOnboarding`); `public/index.html` (theme
script); `lib/store.js` (`DATA`, `writeJson`); `lib/secrets.js` (`save`, `load`, `has`, `clear`, `supported`);
`lib/windows-powershell.js` (`windowsPowerShellEnv`);
`lib/cli-bin.js` (`resolve`, `command`, `cmdArg`); `lib/server/workspace.js` (`isDriveRoot`, `workspaceProblem`,
`resolveWorkspace`); `lib/skills.js` (`toolConfig`); `providers/claude-cli.js`
(`buildArgs`, `allowRules`, `rulePath`, `run`, `complete`), `providers/copilot-cli.js`; `lib/server/chat.js` (`runTurn`
file filter); `tools/office-mcp.js` (`realOf`, `outsideRoot`, `resolveIn`, `outputIn`);
`tools/excel.js` (`recalc`); `test/security.test.js` (commit `1db5dc1` "fix: security review hardening").
