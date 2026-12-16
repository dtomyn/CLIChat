// Claude Code CLI provider.
// Drives `claude -p` in streaming JSON mode and translates its events into
// the simple event stream every Lumen provider speaks (see providers/README.md).

const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const cli = require('../lib/cli-bin');
const workiq = require('../lib/workiq');
const { officeLabel, adoLabel, lumenLabel, savedFile, pendingChangeSet, proposalTool } = require('../lib/tool-labels');

const ACCESS_TOOLS = {
  // Plain-language access levels → the Claude Code tools they unlock.
  chat: ['WebSearch', 'WebFetch'],
  read: ['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'],
  edit: ['Read', 'Glob', 'Grep', 'Write', 'Edit', 'NotebookEdit', 'WebSearch', 'WebFetch', 'TodoWrite'],
  full: ['default'],
};
// Built-in tools that touch files. --tools switches them on, but they are never allowed by bare name: a bare `Read` or
// `Edit` permission rule matches every path on the computer. allowRules scopes them to folders instead.
const FILE_TOOLS = new Set(['Read', 'Glob', 'Grep', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
// The skills' reference files live here, outside the project folder, and the AI is told to open them (skills.promptFor).
const SKILLS_DIR = path.join(__dirname, '..', 'skills');

const BIN = cli.resolve('claude', process.platform === 'win32'
  ? [path.join(os.homedir(), '.local', 'bin', 'claude.exe'), path.join(process.env.APPDATA || '', 'npm', 'claude.cmd')]
  : [path.join(os.homedir(), '.local', 'bin', 'claude'), '/usr/local/bin/claude', '/opt/homebrew/bin/claude'], process.env.CLAUDE_CLI_PATH);
const launch = (args, opts) => { const c = cli.command(BIN, args); return spawn(c.command, c.args, { windowsHide: true, ...c.options, ...opts }); };

// `claude --help`, read once to see which options this version has. A failed read is tried again on the next turn.
let help = null;
function claudeHelp() {
  if (!help) {
    help = new Promise((resolve) => {
      const c = cli.command(BIN, ['--help']);
      execFile(c.command, c.args, { ...c.options, timeout: 15000, windowsHide: true, maxBuffer: 4 << 20 }, (err, stdout) => {
        if (err) help = null;
        resolve(err ? '' : String(stdout));
      });
    });
  }
  return help;
}

/**
 * A folder as a Claude Code permission-rule path. Claude Code's Read and Edit rules follow the gitignore pattern syntax,
 * and `//path` is an absolute path from the filesystem root; on Windows a path is normalized to POSIX form before it is
 * matched (C:\Users\alice → /c/Users/alice), so that folder's rule is `Read(//c/Users/alice/**)`. See Claude Code's
 * docs, Identity and Access Management › Permission rule syntax › Read & Edit (code.claude.com/docs/en/iam).
 * Anything but letters, digits and / . _ ~ - becomes `?` (one character in a folder name): spaces and commas would split
 * the --allowedTools list, parentheses would end the rule, and [ ] * ? ! # \ mean something in a pattern. The rule then
 * still names this folder, and nothing outside it.
 */
function rulePath(dir, platform = process.platform) {
  const p = platform === 'win32'
    ? path.win32.resolve(dir).replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`)
    : path.posix.resolve(dir);
  return `/${p.replace(/\/+$/, '').replace(/[^\p{L}\p{N}/._~-]/gu, (c) => (c.length > 1 ? '*' : '?'))}`;
}

const WEB_TOOLS = ['WebSearch', 'WebFetch'];
/** The Claude Code tools for an access level; with the web off, the two web tools are left out. */
const toolsFor = (access, web = true) => (ACCESS_TOOLS[access] || ACCESS_TOOLS.read).filter((t) => web !== false || !WEB_TOOLS.includes(t));

/** The --allowedTools entries for an access level: other tools by name, file tools only inside these folders (the
 *  project folder, the chat's other folders, and Lumen's skills folder for reading). */
function allowRules(access, cwd, skillsDir = SKILLS_DIR, platform = process.platform, folders = [], web = true) {
  const tools = toolsFor(access, web);
  const rules = tools.filter((t) => !FILE_TOOLS.has(t));
  if (tools.includes('Read')) { // Read rules also cover Glob and Grep
    if (cwd) rules.push(`Read(${rulePath(cwd, platform)}/**)`);
    for (const f of folders) rules.push(`Read(${rulePath(f, platform)}/**)`);
    rules.push(`Read(${rulePath(skillsDir, platform)}/**)`);
  }
  if (tools.includes('Edit')) { // Edit rules also cover Write and NotebookEdit
    if (cwd) rules.push(`Edit(${rulePath(cwd, platform)}/**)`);
    for (const f of folders) rules.push(`Edit(${rulePath(f, platform)}/**)`);
  }
  return rules;
}

/** The command-line arguments for one turn (no side effects; tested in test/claude-args.test.js). */
function buildArgs({ access = 'read', cwd, folders = [], model, sessionId, systemPrompt, systemPromptFile, tools: extra, skillsDir = SKILLS_DIR, platform = process.platform, web = true } = {}) {
  folders = access === 'chat' ? [] : (folders || []).filter((f) => typeof f === 'string' && f); // "Just chat" reaches no files
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
  if (model && model !== 'default') args.push('--model', model);
  if (sessionId) args.push('--resume', sessionId);
  if (systemPromptFile) args.push('--append-system-prompt-file', systemPromptFile);
  else if (systemPrompt) args.push('--append-system-prompt', systemPrompt);
  // Skills' tools arrive as MCP servers; only Lumen's servers load, and only the listed tools are allowed.
  const mcpAllowed = (extra?.allow || []).map((t) => t.tool === '*' ? `mcp__${t.server}` : `mcp__${t.server}__${t.tool}`); // '*' = every tool the server offers
  if (extra?.servers) {
    const mcpServers = workiq.mcpServers(extra.servers, extra.allow || [], 'claude-cli');
    args.push('--mcp-config', JSON.stringify({ mcpServers }), '--strict-mcp-config');
  }
  if (access === 'full') {
    args.push('--permission-mode', 'acceptEdits');
    if (mcpAllowed.length) args.push('--allowedTools', mcpAllowed.join(','));
  } else {
    args.push('--tools', toolsFor(access, web).join(','));
    const allowedList = [...allowRules(access, cwd, skillsDir, platform, folders, web), ...mcpAllowed];
    if (allowedList.length) args.push('--allowedTools', allowedList.join(','));
    if (access === 'edit') args.push('--permission-mode', 'acceptEdits');
  }
  // The web off: refused by name as well, so no level (not even one that lists every tool) can search or read the web.
  if (web === false) args.push('--disallowedTools', WEB_TOOLS.join(','));
  // The chat's other folders are working folders too (the rules above say what may be done in them).
  for (const f of folders) args.push('--add-dir', f);
  return args;
}

function friendlyTool(name, input = {}) {
  const base = (p) => (p ? path.basename(String(p)) : '');
  switch (name) {
    case 'Read': return { icon: 'file', label: `Reading ${base(input.file_path) || 'a file'}`, file: input.file_path };
    case 'Write': return { icon: 'pen', label: `Creating ${base(input.file_path) || 'a file'}`, file: input.file_path, writes: true };
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return { icon: 'pen', label: `Updating ${base(input.file_path || input.notebook_path) || 'a file'}`, file: input.file_path || input.notebook_path, writes: true };
    case 'Glob': return { icon: 'search', label: 'Looking through your files' };
    case 'Grep': return { icon: 'search', label: input.pattern ? `Searching for “${String(input.pattern).slice(0, 40)}”` : 'Searching your files' };
    case 'WebSearch': return { icon: 'globe', label: input.query ? `Searching the web for “${String(input.query).slice(0, 50)}”` : 'Searching the web' };
    case 'WebFetch': {
      let host = '';
      try { host = new URL(input.url).hostname; } catch {}
      return { icon: 'globe', label: host ? `Reading ${host}` : 'Reading a web page' };
    }
    case 'Bash': case 'PowerShell': return { icon: 'terminal', label: input.description || 'Running a command' };
    case 'TodoWrite': return { icon: 'list', label: 'Planning the steps' };
    case 'Task': case 'Agent': return { icon: 'spark', label: input.description || 'Bringing in a helper' };
    case 'Skill': return { icon: 'spark', label: `Using skill ${input.skill || ''}`.trim() };
    default:
      if (name.startsWith('mcp__office__')) return officeLabel(name.slice('mcp__office__'.length), input); // Lumen's bundled Office tools
      if (name.startsWith('mcp__lumen__')) return lumenLabel(name.slice('mcp__lumen__'.length), input); // questions about Lumen itself
      if (name.startsWith('mcp__ado__')) return adoLabel(name.slice('mcp__ado__'.length), input); // Lumen's Azure DevOps tools
      return { icon: 'spark', label: `Using ${name.replace(/^mcp__[^_]+__/, '').replace(/_/g, ' ')}` };
  }
}

module.exports = {
  id: 'claude-cli',
  name: 'Claude',
  vendor: 'Anthropic · Claude Code',
  description: 'Uses the Claude Code command-line tool you are already signed in to.',
  models: [
    // Labels follow Microsoft 365 Copilot's response modes so people learn one vocabulary.
    { id: 'default', label: 'Auto', hint: 'Your Claude Code default model' },
    { id: 'haiku', label: 'Quick response', hint: 'Haiku — fast answers for simple asks' },
    { id: 'sonnet', label: 'Balanced', hint: 'Sonnet — a great all-rounder' },
    { id: 'opus', label: 'Think deeper', hint: 'Opus — careful reasoning, slower' },
  ],
  supportsResume: true,
  buildArgs, rulePath, allowRules, toolsFor, // exported for tests
  _resetHelp: () => { help = null; }, // test hook

  async connectWorkiq({ cwd }) {
    const config = workiq.mcpServers({ m365: workiq.server() }, [], 'claude-cli');
    await workiq.openWindow(BIN, ['--mcp-config', JSON.stringify({ mcpServers: config }), '--strict-mcp-config', '--tools', '', '/mcp'], cwd);
  },

  detect() {
    return new Promise((resolve) => {
      const c = cli.command(BIN, ['--version']);
      execFile(c.command, c.args, { ...c.options, timeout: 15000, windowsHide: true }, (err, stdout) => {
        if (err) return resolve({ available: false, problem: 'missing', message: 'Claude Code isn\'t installed on this computer. Install it from https://claude.com/claude-code, then run `claude` once to sign in.', steps: [
          { text: 'Open https://claude.com/claude-code in your web browser and follow the download instructions for Windows.' },
          { text: 'When it has installed, open the Start menu, type PowerShell and press Enter.' },
          { text: 'Type this line and press Enter. Follow the sign-in page that opens:', command: 'claude' },
          { text: 'Come back to Lumen, open Settings and choose Check again.' }] });
        resolve({ available: true, version: String(stdout).trim() });
      });
    });
  },

  /**
   * Run one turn. Calls `emit(event)` for each event; resolves when finished.
   * Events: {type:'session', id} {type:'text', text} {type:'tool', id, icon, label}
   *         {type:'tool_done', id, ok} {type:'usage', costUsd, durationMs} {type:'error', message}
   *         {type:'session_lost'}: the conversation to continue is gone from Claude Code (runTurn starts afresh)
   */
  run({ prompt, sessionId, systemPrompt, cwd, folders, model, access = 'read', web = true, signal, tools: extra }, emit) {
    return claudeHelp().then((helpText) => new Promise((resolve) => {
      if (signal?.aborted) return resolve(); // Stop was pressed while Lumen checked the engine's options

      // Long instructions go in a temporary file when this version can read one: a command line is limited in size.
      let promptFile = null;
      if (systemPrompt && /--append-system-prompt-file\b/.test(helpText)) {
        const file = path.join(os.tmpdir(), `lumen-instructions-${crypto.randomUUID()}.md`);
        try { fs.writeFileSync(file, systemPrompt, { encoding: 'utf8', mode: 0o600, flag: 'wx' }); promptFile = file; } catch { /* inline instead */ }
      }
      const removePromptFile = () => { if (promptFile) { try { fs.rmSync(promptFile, { force: true }); } catch {} promptFile = null; } };

      const args = buildArgs({ access, cwd, folders, model, sessionId, systemPrompt, systemPromptFile: promptFile, tools: extra, web });
      if (cli.tooLong(cli.command(BIN, args))) {
        const update = promptFile ? '' : ' Updating Claude Code may also help.';
        removePromptFile();
        emit({ type: 'error', message: `This chat's instructions are too long for Claude to start. Remove some skills from the agent or this chat, or attach fewer kinds of files, then try again.${update}` });
        return resolve();
      }

      let child;
      try { child = launch(args, { cwd, env: { ...process.env } }); }
      catch (err) { removePromptFile(); emit({ type: 'error', message: `Could not start Claude: ${err.message}` }); return resolve(); }
      child.stdin.on('error', () => {}); // Claude may exit (or be stopped) before it has read a long prompt
      child.stdin.end(prompt); // prompt via stdin: no quoting/length issues
      // Decoded as a stream, so a character split across two chunks isn't garbled.
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');

      let workiqStatus;
      if (extra?.servers?.m365) workiq.emitStatus(emit, 'pending');

      let buf = '';
      let stderr = '';
      let sawText = false;
      let finished = false;
      let failed = false;
      const toolNames = {};

      const onAbort = () => cli.stop(child);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      let sentSession = false;
      const handle = (msg) => {
        if (msg.session_id && !sentSession) { sentSession = true; emit({ type: 'session', id: msg.session_id }); }
        if (msg.type === 'system' && msg.subtype === 'init' && extra?.servers?.m365) {
          const m365 = (msg.mcp_servers || []).find((s) => s.name === 'm365');
          workiqStatus = m365?.status || 'not_configured';
          const count = (msg.tools || []).filter((t) => typeof t === 'string' && t.startsWith('mcp__m365__')).length;
          workiq.emitStatus(emit, workiqStatus, m365?.error, count);
        } else if (msg.type === 'stream_event' && !msg.parent_tool_use_id) {
          const ev = msg.event || {};
          if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
            sawText = true;
            emit({ type: 'text', text: ev.delta.text });
          } else if (ev.type === 'content_block_start' && ev.content_block?.type === 'text' && sawText) {
            emit({ type: 'text', text: '\n\n' });
          }
        } else if (msg.type === 'assistant') {
          for (const block of msg.message?.content || []) {
            if (block.type === 'tool_use') {
              toolNames[block.id] = block.name;
              emit({ type: 'tool', id: block.id, ...friendlyTool(block.name, block.input) });
            }
          }
        } else if (msg.type === 'user') {
          for (const block of msg.message?.content || []) {
            if (block.type !== 'tool_result') continue;
            emit({ type: 'tool_done', id: block.tool_use_id, ok: !block.is_error });
            // Lumen's tools report the file they saved (a file card) or a staged proposal (an Approve card): an Azure DevOps
            // change, or starting a lifecycle run or stage.
            const [, server, tool] = /^mcp__([a-z0-9]+)__(.+)$/.exec(toolNames[block.tool_use_id] || '') || [];
            if (!block.is_error && (server === 'office' || server === 'ado' || proposalTool(server, tool))) {
              const text = Array.isArray(block.content) ? block.content.map((c) => c.text || '').join('') : block.content;
              // Only the file tools' results become file cards; the lumen server only ever proposes.
              const saved = server !== 'lumen' && savedFile(text);
              if (saved) emit({ type: 'file', path: saved });
              const pending = proposalTool(server, tool) && pendingChangeSet(text);
              if (pending) emit({ type: 'approval', id: pending });
            }
          }
        } else if (msg.type === 'result') {
          finished = true;
          if (msg.is_error && msg.result) emit({ type: 'error', message: String(msg.result) });
          else if (!sawText && msg.result) emit({ type: 'text', text: String(msg.result) });
          emit({ type: 'usage', costUsd: msg.total_cost_usd, durationMs: msg.duration_ms });
        }
      };
      const readLine = (text) => {
        const line = text.trim();
        if (!line) return;
        try { handle(JSON.parse(line)); } catch { /* ignore non-JSON noise */ }
      };

      child.stdout.on('data', (chunk) => {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          readLine(line);
        }
      });
      child.stderr.on('data', (c) => { stderr += c; });
      child.on('error', (err) => { failed = true; removePromptFile(); emit({ type: 'error', message: `Could not start Claude: ${err.message}` }); });
      child.on('close', (code) => {
        if (signal) signal.removeEventListener('abort', onAbort);
        removePromptFile();
        readLine(buf); buf = ''; // a last line without a line break
        // The conversation this chat continues is gone from Claude Code: its project folder changed, or Claude Code
        // cleaned up old conversations. runTurn starts afresh from the stored messages.
        if (sessionId && !finished && !failed && !signal?.aborted && /no conversation found/i.test(stderr)) { emit({ type: 'session_lost' }); return resolve(); }
        if (extra?.servers?.m365 && (!workiqStatus || workiqStatus === 'pending')) workiq.emitStatus(emit, 'not-checked',
          workiqStatus ? 'The AI engine ended before the Microsoft 365 connection check finished.' : 'The AI engine did not report a Microsoft 365 connection status.');
        if (!finished && !failed && !signal?.aborted && code !== 0) {
          const hint = /resume|session/i.test(stderr) ? ' (the previous conversation could not be resumed)' : '';
          emit({ type: 'error', message: (stderr.trim().split('\n').slice(-3).join(' ') || `Claude exited with code ${code}`) + hint });
        }
        resolve();
      });
    }));
  },

  /** One-shot, tool-less completion used for small helper tasks (titles, drafting assistants, long-chat summaries). */
  complete({ prompt, cwd, signal }) {
    return new Promise((resolve) => {
      // No tools and none of the person's own MCP servers: an empty --mcp-config with --strict-mcp-config.
      const child = launch(['-p', '--model', 'haiku', '--tools', '', '--mcp-config', '{"mcpServers":{}}', '--strict-mcp-config', '--no-session-persistence'], { cwd: cwd || os.tmpdir() });
      let out = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (c) => { out += c; });
      child.stdin.on('error', () => {});
      const timer = setTimeout(() => cli.stop(child), 60000);
      signal?.addEventListener('abort', () => cli.stop(child), { once: true }); // Lumen stopped waiting (a summary that took too long)
      child.on('error', () => { clearTimeout(timer); resolve(''); });
      child.on('close', () => { clearTimeout(timer); resolve(out.trim()); });
      child.stdin.end(prompt);
    });
  },
};
