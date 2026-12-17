// GitHub Copilot CLI provider (`copilot`, also what `gh copilot` runs).
// Drives Copilot in prompt mode with JSONL output (`--output-format json`, Copilot CLI 1.0+) and translates
// its session events (assistant.message_delta, tool.execution_start/complete, session.error…) into the
// simple event stream every Lumen provider speaks (see providers/README.md).
//
// - The prompt goes in on stdin, so long prompts and quotes survive on Windows.
// - Conversation memory: Lumen picks the session UUID and passes it with --session-id (or --resume=<id> on
//   older CLIs), which creates the session on the first turn and resumes it afterwards.
// - Copilot has no "append system prompt" flag, so the assistant's instructions are sent at the top of the
//   first message of a session (and again only if they change).

const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const os = require('os');
const cli = require('../lib/cli-bin');
const workiq = require('../lib/workiq');
const { officeLabel, adoLabel, lumenLabel, savedFile, pendingChangeSet, proposalTool, base } = require('../lib/tool-labels');

const LOCAL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BIN = cli.resolve('copilot', process.platform === 'win32'
  ? [path.join(LOCAL, 'Microsoft', 'WinGet', 'Links', 'copilot.exe'), path.join(LOCAL, 'GitHubCopilotCLI', 'copilot.exe'), path.join(process.env.APPDATA || '', 'npm', 'copilot.cmd')]
  : [path.join(os.homedir(), '.local', 'bin', 'copilot'), '/usr/local/bin/copilot', '/opt/homebrew/bin/copilot'], process.env.COPILOT_CLI_PATH);
const launch = (args, opts) => { const c = cli.command(BIN, args); return spawn(c.command, c.args, { windowsHide: true, ...c.options, ...opts }); };
const run = (args, opts, cb) => { const c = cli.command(BIN, args); return execFile(c.command, c.args, { windowsHide: true, ...c.options, ...opts }, cb); };

// Flags every run shares: machine-readable output, no prompts, no self-update, no GitHub MCP server
// (Lumen users work with documents, not repositories).
const STANDALONE_WORKIQ_FLAGS = ['--disable-mcp-server=m365', '--disable-mcp-server=WorkIQ', '--disable-mcp-server=workiq'];
const COMMON = ['--output-format', 'json', '--no-color', '--no-auto-update', '--no-ask-user', '--disable-builtin-mcps', ...STANDALONE_WORKIQ_FLAGS];

// With --no-auto-update the launcher may run an older bundled CLI than `copilot --version` reports.
// Newer CLIs set or resume a session with --session-id; older ones (e.g. 1.0.10) only have --resume=<id>,
// which also starts a new session with that UUID. Ask the CLI that will actually run which one it knows.
function sessionArgs(helpText, id) {
  return /--session-id\b/.test(String(helpText || '')) ? ['--session-id', id] : [`--resume=${id}`];
}
// Read once; a failed read (not installed yet, a slow first start) is tried again on the next turn.
let helpText = null;
function runHelp() {
  if (!helpText) {
    helpText = new Promise((resolve) => {
      run(['--no-auto-update', '--help'], { timeout: 15000 }, (err, stdout) => {
        if (err) helpText = null;
        resolve(err ? '' : String(stdout));
      });
    });
  }
  return helpText;
}

function connectorArgs(help, servers = {}, allow = []) {
  if (!/--mcp-github-auth\b/.test(help)) {
    throw new Error('Update GitHub Copilot to use the Work IQ connector in Lumen. This engine does not support signed-in GitHub authentication for the connection.');
  }
  const mcpServers = workiq.mcpServers(servers, allow, 'copilot-cli');
  mcpServers[workiq.CONNECTOR_NAME] = workiq.connector();
  return ['--additional-mcp-config', JSON.stringify({ mcpServers }),
    '--mcp-github-auth', `${workiq.CONNECTOR_NAME}=${new URL(workiq.CONNECTOR_URL).origin}`];
}

// Plain-language access levels → Copilot permission flags. Denials win over --allow-all-tools.
const ACCESS_FLAGS = {
  chat: ['--available-tools=web_fetch', '--allow-all-tools', '--allow-all-urls', '--deny-tool=shell', '--deny-tool=write'],
  read: ['--allow-all-tools', '--allow-all-urls', '--deny-tool=shell', '--deny-tool=write'],
  edit: ['--allow-all-tools', '--allow-all-urls', '--deny-tool=shell'],
  full: ['--allow-all'],
};

const WEB_TOOL_NAMES = ['web_fetch', 'web_search'];
// An empty --available-tools= means "no limit" to Copilot, so "Just chat" with the web off names a tool that does not
// exist: nothing real is available, and the list is never empty.
const NO_TOOLS = 'lumen_no_tools';
/** The permission flags for an access level. With the web off no address is allowed and both web tools are removed
 *  (the list of tools the model sees) and every address is denied (denials win), at every level. */
function accessFlags(access, web = true) {
  const flagsFor = ACCESS_FLAGS[access] || ACCESS_FLAGS.read;
  if (web !== false) return flagsFor;
  const flags = flagsFor.flatMap((f) => {
    if (f === '--allow-all-urls') return [];
    if (f === '--allow-all') return ['--allow-all-tools', '--allow-all-paths']; // --allow-all includes every address
    if (f === '--available-tools=web_fetch') return [`--available-tools=${NO_TOOLS}`];
    return [f];
  });
  return [...flags, `--excluded-tools=${WEB_TOOL_NAMES.join(',')}`, '--deny-tool=url'];
}

function friendlyTool(name, input = {}, d = {}) {
  if (d.mcpServerName === 'office' && d.mcpToolName) return officeLabel(d.mcpToolName, input);
  if (d.mcpServerName === 'lumen' && d.mcpToolName) return lumenLabel(d.mcpToolName, input);
  if (d.mcpServerName === 'ado' && d.mcpToolName) return adoLabel(d.mcpToolName, input);
  const file = input.path || input.file_path || input.filePath;
  switch (name) {
    case 'view': case 'read': case 'show_file': return { icon: 'file', label: `Reading ${base(file) || 'a file'}`, file };
    case 'create': return { icon: 'pen', label: `Creating ${base(file) || 'a file'}`, file, writes: true };
    case 'edit': case 'str_replace': case 'str_replace_editor': case 'apply_patch': case 'write':
      return { icon: 'pen', label: `Updating ${base(file) || 'a file'}`, file, writes: !!file };
    case 'glob': return { icon: 'search', label: 'Looking through your files' };
    case 'grep': case 'rg': return { icon: 'search', label: input.pattern ? `Searching for “${String(input.pattern).slice(0, 40)}”` : 'Searching your files' };
    case 'web_fetch': {
      let host = '';
      try { host = new URL(input.url).hostname; } catch {}
      return { icon: 'globe', label: host ? `Reading ${host}` : 'Reading a web page' };
    }
    case 'web_search': return { icon: 'globe', label: input.query ? `Searching the web for “${String(input.query).slice(0, 50)}”` : 'Searching the web' };
    case 'bash': case 'powershell': case 'shell': return { icon: 'terminal', label: input.description || 'Running a command' };
    case 'report_intent': return { icon: 'spark', label: input.intent || 'Thinking it through' };
    case 'update_todo': case 'todo': return { icon: 'list', label: 'Planning the steps' };
    case 'task': return { icon: 'spark', label: input.description || 'Bringing in a helper' };
    case 'skill': return { icon: 'spark', label: `Using skill ${input.skill || input.name || ''}`.trim() };
    default: return { icon: 'spark', label: `Using ${String(d.mcpToolName || name).replace(/_/g, ' ')}` };
  }
}

function friendlyError(msg) {
  if (/\bworkiq\b|\bm365\b/i.test(msg)) {
    return `Microsoft 365: ${workiq.diagnostic(msg)} Open Settings > Connections > SharePoint & Microsoft 365 to check sign-in and connection details.`;
  }
  if (/no authentication|not (logged|signed) in|\/login|unauthori[sz]ed|401/i.test(msg)) {
    return `GitHub Copilot isn't signed in on this computer. ${msg}`;
  }
  if (/subscription|not enabled|access denied|policy|403/i.test(msg)) return `Your GitHub account can't use GitHub Copilot on this computer (check your Copilot subscription or your organization's policy). ${msg}`;
  if (/quota|rate.?limit|429/i.test(msg)) return `Copilot's usage limit was reached. Try again later or pick a different model. ${msg}`;
  return msg;
}

/**
 * Reads Copilot's JSONL stream line by line. Give it the stream decoded as text (setEncoding('utf8')), so a character
 * split across two chunks isn't garbled; call `.flush()` when the stream ends for a last line without a line break.
 */
function lineReader(onJson, onOther) {
  let buf = '';
  const readLine = (text) => {
    const line = text.trim();
    if (!line) return;
    let msg = null;
    try { msg = JSON.parse(line); } catch {}
    if (!msg || typeof msg.type !== 'string') return onOther(line);
    // One odd event must not end the reply, nor (thrown inside a stream handler) stop Lumen itself.
    try { onJson(msg); } catch (e) { console.error(`Skipped a Copilot event (${msg.type}): ${e.message}`); }
  };
  const read = (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      readLine(line);
    }
  };
  read.flush = () => { const rest = buf; buf = ''; readLine(rest); };
  return read;
}

const sentInstructions = new Map(); // sessionId -> instructions already given to that session

/** Copilot's options for the chat's other folders: each is a folder it may work in, like its working folder. */
const folderArgs = (folders) => (Array.isArray(folders) ? folders : []).filter((f) => typeof f === 'string' && f).flatMap((f) => ['--add-dir', f]);

module.exports = {
  id: 'copilot-cli',
  name: 'GitHub Copilot',
  vendor: 'GitHub · Copilot',
  description: 'Uses GitHub Copilot on this computer (`copilot` / `gh copilot`). Requires a Copilot subscription.',
  models: [
    { id: 'default', label: 'Default', hint: 'Whatever your Copilot plan selects' },
    { id: 'auto', label: 'Auto', hint: 'Copilot picks the best model for each request' },
  ],
  supportsResume: true,
  sessionArgs, accessFlags, // exported for tests
  folderArgs, // exported for tests
  _resetHelp: () => { helpText = null; }, // test hook

  async connectWorkiq({ cwd }) {
    const config = connectorArgs(await runHelp());
    await workiq.openWindow(BIN, ['--no-auto-update', '--disable-builtin-mcps', ...STANDALONE_WORKIQ_FLAGS, ...config, '--available-tools=',
      '-i', '/mcp'], cwd);
  },

  detect() {
    return new Promise((resolve) => {
      run(['--no-auto-update', '--version'], { timeout: 15000 }, (err, stdout) => {
        if (err) return resolve({ available: false, problem: 'missing', message: 'GitHub Copilot isn\'t installed on this computer. Install it (`winget install GitHub.Copilot` or `npm i -g @github/copilot`), then run `copilot` and `/login` once — or sign in with `gh auth login`.', steps: [
          { text: 'Open the Start menu, type PowerShell and press Enter.' },
          { text: 'Paste this line and press Enter:', command: 'winget install GitHub.Copilot' },
          { text: 'When it has finished, type this line and press Enter:', command: 'copilot' },
          { text: 'Type this and press Enter, then follow the sign-in page that opens:', command: '/login' },
          { text: 'Come back to Lumen, open Settings and choose Check again.' }] });
        const version = String(stdout).trim().split('\n')[0];
        const major = Number((/(\d+)\.\d+/.exec(version) || [])[1]);
        if (major < 1) return resolve({ available: false, version, problem: 'old', steps: [
          { text: 'Open the Start menu, type PowerShell and press Enter.' },
          { text: 'Paste this line and press Enter:', command: 'copilot update' },
          { text: 'Come back to Lumen, open Settings and choose Check again.' }], message: `${version} is too old for Lumen. Update it with \`copilot update\` (1.0 or later is needed).` });
        resolve({ available: true, version });
      });
    });
  },

  run({ prompt, sessionId, systemPrompt, cwd, folders = [], model, access = 'read', web = true, signal, tools: extra }, emit) {
    return runHelp().then((help) => new Promise((resolve) => {
      if (signal?.aborted) return resolve(); // Stop was pressed while Lumen checked the engine's options
      // A new chat's id is only kept once Copilot has answered with it (see 'close'): if this turn fails, the next one
      // starts afresh and replays the stored history instead of continuing an empty conversation.
      const session = sessionId || crypto.randomUUID();

      const managedWorkiq = extra?.workiq === 'managed';
      const connectionPolicy = managedWorkiq
        ? `For Microsoft 365, use only the existing GitHub-managed Work IQ connector, supplied as ${workiq.CONNECTOR_NAME} at ${workiq.CONNECTOR_URL}. Discover its advertised tools. Do not use standalone m365, WorkIQ user servers or the workiq plugin, add a connection, or switch identities after consent/access denial.`
        : 'Microsoft 365 access is not enabled for this request. Do not use Work IQ connectors, standalone WorkIQ servers or plugins, even if they appear in the engine inventory. For Microsoft 365 requests explain that the user needs to turn on Settings > Connections > SharePoint & Microsoft 365, allow file-read access, and use an attended chat. Its skill is included automatically when the connection is on; do not ask the user to add it separately.';
      const instructions = [systemPrompt, connectionPolicy].filter(Boolean).join('\n\n');
      let full = prompt;
      if (sentInstructions.get(session) !== instructions) {
        full = `Follow these instructions for the whole conversation:\n<instructions>\n${instructions}\n</instructions>\n\n${prompt}`;
      }

      const args = [...COMMON, ...sessionArgs(help, session), ...accessFlags(access, web)];
      if (access !== 'chat') args.push(...folderArgs(folders)); // the chat's other folders; "Just chat" reaches no files
      if (model && model !== 'default' && module.exports.models.some((m) => m.id === model)) args.push('--model', model);
      if (managedWorkiq) {
        try { args.push(...connectorArgs(help, extra.servers, extra.allow)); }
        catch (error) {
          workiq.emitStatus(emit, 'failed', error.message);
          emit({ type: 'error', message: error.message });
          return resolve();
        }
      } else {
        args.push(`--disable-mcp-server=${workiq.CONNECTOR_NAME}`);
        const mcpServers = workiq.mcpServers(extra?.servers || {}, extra?.allow || [], 'copilot-cli');
        if (Object.keys(mcpServers).length) args.push('--additional-mcp-config', JSON.stringify({ mcpServers }));
      }
      let workiqStatus;
      const managedName = workiq.CONNECTOR_NAME;
      const discovery = new Map();
      if (managedWorkiq) workiq.emitStatus(emit, 'pending');

      const child = launch(args, { cwd, env: { ...process.env, NO_COLOR: '1' } });
      child.stdin.on('error', () => {});
      child.stdin.end(full); // prompt mode reads the prompt from stdin
      // Decoded as a stream, so a character split across two chunks isn't garbled.
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');

      let stderr = '';
      let plain = '';
      let sawJson = false;
      let sawText = false;
      let failed = false;
      let lastMessage = null;
      const streamed = new Set(); // assistant messageIds already shown via deltas
      const tools = {};
      const onAbort = () => cli.stop(child);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      const text = (t, messageId) => {
        if (!t) return;
        if (sawText && messageId && messageId !== lastMessage) emit({ type: 'text', text: '\n\n' });
        sawText = true; lastMessage = messageId || lastMessage;
        emit({ type: 'text', text: t });
      };

      const handle = (ev) => {
        sawJson = true;
        const d = ev.data || {};
        if (ev.agentId || d.parentToolCallId) return; // a helper agent's inner steps: keep the timeline tidy
        switch (ev.type) {
          case 'assistant.message_delta':
            streamed.add(d.messageId);
            text(d.deltaContent, d.messageId);
            break;
          case 'assistant.message':
            if (!streamed.has(d.messageId)) text(d.content, d.messageId);
            break;
          case 'tool.execution_start': {
            let input = d.arguments || {};
            if (typeof input === 'string') { try { input = JSON.parse(input); } catch { input = {}; } }
            if (!input || typeof input !== 'object') input = {};
            tools[d.toolCallId] = d;
            const f = friendlyTool(d.toolName, input, d);
            if (f.file) f.file = typeof f.file === 'string' ? path.resolve(cwd || '.', f.file) : undefined;
            emit({ type: 'tool', id: d.toolCallId, ...f });
            break;
          }
          case 'tool.execution_complete': {
            emit({ type: 'tool_done', id: d.toolCallId, ok: d.success !== false });
            for (const e of Array.isArray(d.fileEdits) ? d.fileEdits : []) if (typeof e?.path === 'string' && e.path) emit({ type: 'file', path: e.path });
            const started = tools[d.toolCallId];
            const server = started?.mcpServerName;
            if (d.success !== false && (server === 'office' || server === 'ado' || proposalTool(server, started?.mcpToolName))) {
              const text = d.result?.content || (d.result?.contents || []).map((c) => c.text || '').join('');
              // Only the file tools' results become file cards; the lumen server only ever proposes.
              const saved = server !== 'lumen' && savedFile(text);
              if (saved) emit({ type: 'file', path: saved });
              const pending = proposalTool(started.mcpServerName, started.mcpToolName) && pendingChangeSet(text);
              if (pending) emit({ type: 'approval', id: pending });
            }
            break;
          }
          case 'session.mcp_servers_loaded': {
            const office = (d.servers || []).find((s) => s.name === 'office');
            if (office?.status === 'failed') {
              emit({ type: 'tool', id: 'office-mcp', icon: 'sheet', label: 'Couldn\'t start the document and spreadsheet tools' });
              emit({ type: 'tool_done', id: 'office-mcp', ok: false });
            }
            const ado = (d.servers || []).find((s) => s.name === 'ado');
            if (ado?.status === 'failed') {
              emit({ type: 'tool', id: 'ado-mcp', icon: 'board', label: 'Couldn\'t connect to Azure DevOps' });
              emit({ type: 'tool_done', id: 'ado-mcp', ok: false });
            }
            if (managedWorkiq) {
              const connector = (d.servers || []).find((s) => s.name === managedName);
              workiqStatus = connector?.status || 'not-checked';
              workiq.emitStatus(emit, workiqStatus, connector?.error || (!connector
                ? 'The engine did not report the configured Work IQ connector. Check Work IQ in the Connectors view; similarly named user servers or plugins are not this connection.' : undefined), discovery.get(managedName));
            }
            break;
          }
          case 'session.mcp_server_status_changed':
            if (managedWorkiq && d.serverName === managedName) {
              workiqStatus = d.status;
              workiq.emitStatus(emit, d.status, d.error);
            }
            break;
          case 'session.mcp_server_tools_loaded':
            if (managedWorkiq) {
              discovery.set(d.serverName, d.toolCount);
              if (d.serverName === managedName) workiq.emitStatus(emit, undefined, undefined, d.toolCount);
            }
            break;
          case 'session.error':
            failed = true;
            emit({ type: 'error', message: friendlyError(d.message || 'Copilot reported an error.') });
            break;
          default: break;
        }
      };

      const reader = lineReader(handle, (line) => { plain += `${line}\n`; });
      child.stdout.on('data', reader);
      child.stderr.on('data', (c) => { stderr += c; });
      child.on('error', (err) => { failed = true; emit({ type: 'error', message: `Could not start Copilot: ${err.message}` }); });
      child.on('close', (code) => {
        if (signal) signal.removeEventListener('abort', onAbort);
        reader.flush();
        if (managedWorkiq && (!workiqStatus || workiqStatus === 'pending')) workiq.emitStatus(emit, 'not-checked',
          workiqStatus ? 'The AI engine ended before the Microsoft 365 connection check finished.' : 'The AI engine did not report a Microsoft 365 connection status.');
        if (!sawJson && plain.trim() && code === 0) text(plain.trim()); // very old CLIs ignore --output-format
        if (code === 0 && sawText) sentInstructions.set(session, instructions);
        if (code === 0 && !failed && !signal?.aborted) emit({ type: 'session', id: session });
        if (signal?.aborted || failed) return resolve();
        if (code !== 0) {
          const msg = (stderr.trim() || plain.trim()).split('\n').slice(-4).join(' ') || `Copilot exited with code ${code}`;
          emit({ type: 'error', message: friendlyError(msg) });
        } else if (!sawText) {
          emit({ type: 'error', message: 'Copilot returned no answer.' });
        }
        resolve();
      });
    }));
  },

  /** One-shot, tool-less completion used for small helper tasks (titles, drafting assistants, long-chat summaries). */
  complete({ prompt, cwd, signal }) {
    return new Promise((resolve) => {
      const child = launch([...COMMON, `--disable-mcp-server=${workiq.CONNECTOR_NAME}`, '--available-tools=', '--deny-tool=shell', '--deny-tool=write'], { cwd: cwd || os.tmpdir(), env: { ...process.env, NO_COLOR: '1' } });
      let out = '';
      const reader = lineReader((ev) => {
        if (ev.type === 'assistant.message' && !ev.agentId && ev.data?.content) out = ev.data.content;
      }, () => {});
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', reader);
      child.stdin.on('error', () => {});
      const timer = setTimeout(() => cli.stop(child), 90000);
      signal?.addEventListener('abort', () => cli.stop(child), { once: true }); // Lumen stopped waiting (a summary that took too long)
      child.on('error', () => { clearTimeout(timer); resolve(''); });
      child.on('close', () => { clearTimeout(timer); reader.flush(); resolve(String(out).trim()); });
      child.stdin.end(prompt);
    });
  },
};
