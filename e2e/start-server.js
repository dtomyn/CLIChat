// Starts Lumen for the browser tests on 127.0.0.1 only, with throw-away data and a stand-in engine.
// The stand-in "engine" has no AI: it recognises which prompt was run, calls the real plan tools from
// tools/*.js on the files named in the prompt, and streams their results back the way a real engine would.
// So the tests exercise the UI and the real tool code, but not the quality of an AI's wording.

const fs = require('fs');
const path = require('path');
const { ROOT, DATA, PROJECT, PORT } = require('./paths');

fs.rmSync(ROOT, { recursive: true, force: true });
fs.mkdirSync(PROJECT, { recursive: true });
process.env.LUMEN_DATA = DATA;
process.env.PORT = String(PORT);
process.env.LUMEN_NO_MAP_WATCH = '1'; // the map is built by the tests' own requests, not on a timer
process.env.LUMEN_NO_POWERPOINT = '1'; // briefings: never start PowerPoint from the tests (Make a video shows it needs PowerPoint)

const store = require('../lib/store');
// E2E_ENGINE=copilot or =claude runs that real CLI (uses your sign-in); otherwise the stand-in engine below.
const REAL_ENGINES = { copilot: 'copilot-cli', claude: 'claude-cli' };
const REAL = !!REAL_ENGINES[process.env.E2E_ENGINE];
store.settings.set({ workspace: PROJECT, providerId: REAL ? REAL_ENGINES[process.env.E2E_ENGINE] : 'fake', access: 'edit', onboarded: true });

const project = require('../tools/project');
const backlog = require('../tools/backlog');
const { lumenLabel, officeLabel, pendingChangeSet } = require('../lib/tool-labels');

function findFile(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!e.name.startsWith('.')) { const f = findFile(p, name); if (f) return f; } }
    else if (e.name === name) return p;
  }
  return null;
}

const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');

async function answer(prompt, cwd) {
  const names = [...prompt.matchAll(/"([^"]+\.(?:xml|mpp|xlsx|xlsm|csv))"/g)].map((m) => m[1]);
  const file = (re) => { const n = names.find((x) => re.test(x)); return n && findFile(cwd, n); };
  const plan = file(/\.(xml|mpp)$/i), backlogFile = file(/\.(xlsx|xlsm|csv)$/i);
  const date = /\b(\d{4}-\d{2}-\d{2})\b/.exec(prompt)?.[1];
  if (/plan_lookahead/.test(prompt)) {
    const r = project.lookahead(plan, {});
    return { tool: ['plan_lookahead', { path: plan }], text: `**Look-ahead ${r.window.from} to ${r.window.to}:** ${r.summary}\n\n${r.workstreams.map((w) => `### ${w.workstream}\n${w.starting.map((t) => `- Starting: #${t.id} ${t.task}`).join('\n')}\n${w.waitingOn.map((x) => `- Waiting: ${x.task} on ${x.waitsFor}`).join('\n')}`).join('\n\n')}` };
  }
  if (/plan_change_log/.test(prompt)) {
    const r = project.changeLog(plan, { against: 'last' }, cwd);
    return { tool: ['plan_change_log', { path: plan }], text: `**${r.summary || r.warnings?.[0]}**\n\n${table(['ID', 'Task', 'Why it is material'], (r.material || []).map((c) => [c.id, c.task, c.why]))}` };
  }
  if (/plan_progress_from_backlog/.test(prompt)) {
    const r = await backlog.progressFromBacklog(plan, backlogFile, { statusDate: date });
    return { tool: ['plan_progress_from_backlog', { path: plan, backlog: backlogFile }], text: `**${r.summary}**\n\n${table(['ID', 'Task', 'Now', 'Proposed'], r.proposals.map((p) => [p.taskId, p.task, `${p.currentPercent}%`, `${p.percentComplete}%`]))}\n\nHeld back: ${r.heldBack.map((h) => `#${h.taskId}`).join(', ') || 'none'}` };
  }
  // A lifecycle stage: write the output it was asked for and, when asked to decide, pick the first choice offered.
  const output = /Save your final output as a Markdown file at ("(?:[^"\\]|\\.)*")/.exec(prompt);
  if (output) {
    fs.writeFileSync(path.resolve(cwd, JSON.parse(output[1])), '# Stage output\n\nWritten by the test engine.\n');
    const choice = /decide which of these fits your result: ("(?:[^"\\]|\\.)*")/.exec(prompt);
    return { text: `Saved the stage output.${choice ? `\n\nDecision: ${JSON.parse(choice[1])}` : ''}` };
  }
  return { text: 'This is the test engine. It only answers the new project-plan prompts.' };
}

// Phrases for the chat-path tests (e2e/chat-*.spec.js), read from the typed message only (never from the replayed history):
//   Fail with "<text>"       ends with that error.
//   Fail once with "<text>"  the same, but only the first time that message is sent in a chat (Try again then answers).
//   Take <n> seconds         streams its reply in pieces over that time ("Part 1. Part 2. … All done."); Stop ends it early.
//                            "… with a step" first shows one finished step, "Reading the brief".
//   Say "<text>"             replies with exactly that text (everything up to the message's last quote).
//   Write "<text>" to "<file>"  writes that text (\n for a new line) to the file in the project folder and reports it.
//   What did I send?         replies with what the engine was given: the message, attachments, pinned files, access,
//                            file tools and the prompt (with the conversation replayed), in a code block.
const failedOnce = new Set();
const pause = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) return resolve();
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
});
function whatWasSent(opts) {
  const rel = (p) => { const r = path.relative(opts.cwd || '', p); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p; };
  const pinned = /Key files for this chat \(read them when relevant\): ([^\n]*)/.exec(opts.systemPrompt || '')?.[1];
  const tools = (opts.tools?.allow || []).filter((t) => t.server !== 'lumen').map((t) => t.tool);
  return ['````text', `Message: ${opts.message || ''}`, `Attachments: ${(opts.attachments || []).map(rel).join(', ') || 'none'}`,
    `Pinned: ${pinned || 'none'}`, `Access: ${opts.access}`, `File tools: ${[...new Set(tools)].join(', ') || 'none'}`, 'Prompt:', opts.prompt || '', '````'].join('\n');
}

const registry = require('../providers');
if (!REAL) registry.providers.fake = {
  id: 'fake', name: 'Test engine', vendor: 'Lumen tests', description: 'Stand-in engine for browser tests', models: [], supportsResume: false,
  async detect() {
    // LUMEN_E2E_DETECT_DELAY_MS makes the engine check slow, to test that the page does not wait for it.
    const wait = Number(process.env.LUMEN_E2E_DETECT_DELAY_MS) || 0;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    return { available: true, version: 'test' };
  },
  async run(opts, emit) {
    try {
      const said = opts.message || '';
      const fail = /Fail (once )?with "([^"]*)"/.exec(said);
      if (fail) {
        const key = `${opts.conversationId}\n${said}`;
        if (!fail[1] || !failedOnce.has(key)) { failedOnce.add(key); emit({ type: 'error', message: fail[2] }); return; }
      }
      const slow = /Take (\d+(?:\.\d+)?) seconds?/.exec(said);
      if (slow) {
        if (/with a step/.test(said)) { emit({ type: 'tool', id: 'step1', icon: 'file', label: 'Reading the brief' }); emit({ type: 'tool_done', id: 'step1', ok: true }); }
        const pieces = Math.max(1, Math.round(Number(slow[1]) * 4));
        for (let i = 1; i <= pieces && !opts.signal?.aborted; i++) {
          emit({ type: 'text', text: `Part ${i}. ` });
          await pause(250, opts.signal);
        }
        if (!opts.signal?.aborted) emit({ type: 'text', text: 'All done.' });
        return;
      }
      if (/What did I send\?/.test(said)) { emit({ type: 'text', text: whatWasSent(opts) }); return; }
      // "Show my instructions": the instructions the engine was given (agent, skills), in a code block (intent 101).
      if (/Show my instructions/.test(said)) { emit({ type: 'text', text: ['````text', opts.systemPrompt || '', '````'].join('\n') }); return; }
      // "Use template "<file>" from "<skill>"": calls the real use_skill_template with the chat's office server settings
      // and reports the copy, the way a real engine's would (a step, then the file card).
      const tpl = /Use template "([^"]+)" from "([^"]+)"/.exec(said);
      if (tpl) {
        if (!opts.tools?.allow?.some((t) => t.tool === 'use_skill_template')) { emit({ type: 'text', text: `I can't copy templates in this chat (${opts.access}).` }); return; }
        const env = opts.tools.servers.office.env;
        for (const k of ['OFFICE_MCP_ROOT', 'OFFICE_MCP_FOLDERS', 'OFFICE_MCP_READONLY', 'OFFICE_MCP_SKILLS', 'LUMEN_SNAPSHOT_DIR']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
        delete require.cache[require.resolve('../tools/office-mcp')]; // it reads its folders when it loads
        const input = { skill: tpl[2], template: tpl[1] };
        emit({ type: 'tool', id: 't1', ...officeLabel('use_skill_template', input) });
        const r = require('../tools/office-mcp').TOOLS.find((x) => x.name === 'use_skill_template').run(input);
        emit({ type: 'tool_done', id: 't1', ok: true });
        emit({ type: 'file', path: path.resolve(opts.cwd, r.saved) });
        emit({ type: 'text', text: `Copied the template to ${r.saved}.` });
        return;
      }
      // "Run program "<script>" from "<skill>"" (optionally 'with "<input>"'): calls the real run_skill_script with the
      // chat's lumen server settings and shows its card, the way a real engine's would (plan 32, Release 2).
      const prog = /Run program "([^"]+)" from "([^"]+)"(?: with "([^"]*)")?/.exec(said);
      if (prog) {
        if (!opts.tools?.allow?.some((t) => t.tool === 'run_skill_script')) { emit({ type: 'text', text: `I can't run programs in this chat (${opts.access}).` }); return; }
        const env = opts.tools.servers.lumen.env;
        for (const k of ['LUMEN_CONVERSATION_ID', 'LUMEN_WORKSPACE', 'LUMEN_SCRIPT_SKILLS', 'LUMEN_NO_PROPOSALS']) { if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
        delete require.cache[require.resolve('../tools/lumen-mcp')]; // it reads which skills may run programs when it loads
        const input = { skill: prog[2], script: prog[1], args: prog[3] === undefined ? [] : [prog[3]], reason: 'You asked me to run it.' };
        emit({ type: 'tool', id: 't1', ...lumenLabel('run_skill_script', input) });
        const text = require('../tools/lumen-mcp').TOOLS.find((x) => x.name === 'run_skill_script').run(input);
        emit({ type: 'tool_done', id: 't1', ok: true });
        emit({ type: 'approval', id: pendingChangeSet(text) });
        emit({ type: 'text', text: 'It is waiting for you to click **Run**.' });
        return;
      }
      // The turn Lumen starts after running a program: says what it was told.
      if (/^Continue with the task, using the result of the program above\./.test(said)) {
        // The last one: a replayed chat also holds the results of earlier runs.
        const told = [...String(opts.prompt || '').matchAll(/(?:The user|Lumen) ran [^\n]*?(?:exit code -?\d+|two minutes)\./g)].pop();
        emit({ type: 'text', text: `Carrying on. ${told ? told[0] : 'I was not told what happened.'}` });
        return;
      }
      const say = /Say "([\s\S]*)"/.exec(said);
      if (say) { emit({ type: 'text', text: say[1] }); return; }
      // "Start a run of "<workflow>" named "<name>" on "<file>"": calls the Lumen guide's real proposal tool, with the
      // chat and project folder the tool server would get, and shows its Approve card the way a real engine's would.
      const ask = /Start a run of "([^"]+)" named "([^"]+)" on "([^"]+)"/.exec(opts.message || '');
      if (ask && opts.tools?.servers?.lumen) {
        Object.assign(process.env, { LUMEN_CONVERSATION_ID: opts.tools.servers.lumen.env.LUMEN_CONVERSATION_ID, LUMEN_WORKSPACE: opts.tools.servers.lumen.env.LUMEN_WORKSPACE });
        const input = { workflow: ask[1], name: ask[2], sources: [ask[3]] };
        emit({ type: 'tool', id: 't1', ...lumenLabel('lumen_propose_run', input) });
        const text = require('../tools/lumen-mcp').TOOLS.find((x) => x.name === 'lumen_propose_run').run(input);
        emit({ type: 'tool_done', id: 't1', ok: true });
        emit({ type: 'approval', id: pendingChangeSet(text) });
        emit({ type: 'text', text: 'I have proposed the run. It is waiting for you to click **Apply**.' });
        return;
      }
      // The first message of "Draft an update" on the Program map (plan 29, public/js/stale-prompt.js): for a Markdown
      // section, calls the real propose_section_update with the chat's folder and shows its Approve card, the way a real
      // engine's would; for anything else it says the item still holds.
      const stale = /^(\S+) changed in [\s\S]*?\n(\S+) in (.+?) › (.+?) refers to it\./.exec(said);
      if (stale && opts.tools?.servers?.office) {
        const [, source, item, file, heading] = stale;
        if (!/\.(md|markdown|txt)$/i.test(file)) { emit({ type: 'text', text: `${item} still holds after the change to ${source}.` }); return; }
        const env = opts.tools.servers.office.env;
        for (const k of ['OFFICE_MCP_ROOT', 'OFFICE_MCP_FOLDERS', 'OFFICE_MCP_READONLY', 'LUMEN_CONVERSATION_ID', 'FILE_NO_PROPOSALS']) process.env[k] = env[k];
        delete require.cache[require.resolve('../tools/office-mcp')]; // it reads its folders when it loads
        const links = /pass links: (\[.*\])\.$/m.exec(said); // copied from the message, as the skill tells a real engine to
        const input = { path: file, heading, text: `Updated by the test engine after ${source} changed.`, reason: `${source} changed.`, ...(links ? { links: JSON.parse(links[1]) } : {}) };
        emit({ type: 'tool', id: 't1', ...officeLabel('propose_section_update', input) });
        const text = require('../tools/office-mcp').TOOLS.find((x) => x.name === 'propose_section_update').run(input);
        emit({ type: 'tool_done', id: 't1', ok: true });
        emit({ type: 'approval', id: pendingChangeSet(text) });
        emit({ type: 'text', text: 'I have drafted the update. It is waiting for you to click **Apply**.' });
        return;
      }
      // "Write "<text>" to "<file>"": writes the text to that file in the project folder, the way a real engine's own file
      // tool does (a step, then the file event), so Undo can be tested (intent 85).
      const writes = [...(opts.message || '').matchAll(/Write "([^"]*)" to "([^"]+)"/g)];
      if (writes.length) {
        for (const [i, [, text, p]] of writes.entries()) {
          const target = path.resolve(opts.cwd, p);
          if (path.relative(opts.cwd, target).startsWith('..')) throw new Error('The test engine only writes in the project folder.');
          emit({ type: 'tool', id: `w${i}`, icon: 'pen', label: `Updating ${path.basename(target)}`, file: target, writes: true });
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, text.replace(/\\n/g, '\n'));
          emit({ type: 'tool_done', id: `w${i}`, ok: true });
          emit({ type: 'file', path: target });
        }
        emit({ type: 'text', text: `Wrote ${writes.length} file(s).` });
        return;
      }
      // "Save "<file>" …": reports each named file as saved, the way a real engine's file event does (file cards).
      const saves = [...(opts.message || '').matchAll(/Save "([^"]+)"/g)].map((m) => m[1]);
      if (saves.length) {
        for (const p of saves) emit({ type: 'file', path: p });
        emit({ type: 'text', text: `Saved ${saves.length} file(s).` });
        return;
      }
      const r = await answer(opts.prompt, opts.cwd);
      if (r.tool) { emit({ type: 'tool', id: 't1', ...officeLabel(r.tool[0], r.tool[1]) }); await new Promise((s) => setTimeout(s, 150)); emit({ type: 'tool_done', id: 't1', ok: true }); }
      emit({ type: 'text', text: r.text });
    } catch (e) { emit({ type: 'error', message: e.message }); }
  },
  // "Draft it" in the workflow editor (intent 77) gets a fixed workflow: its second stage names an agent this install
  // doesn't have, so it is drafted with Lumen. Every other short answer (chat titles) is "Test chat".
  async complete({ prompt } = {}) {
    // "Draft it" in the agent builder (intent 15): one real skill and one this install doesn't have, which is dropped.
    if (/^Design a helpful AI assistant persona/.test(prompt || '')) {
      return JSON.stringify({ name: 'Sheet Helper', emoji: '📊', tagline: 'Tidies workbooks', instructions: 'You are Sheet Helper. You tidy Excel workbooks and explain what you changed.',
        starters: ['Clean this sheet', 'Find duplicates', 'Add totals'], skills: ['excel', 'no-such-skill'] });
    }
    if (/^Design a delivery workflow/.test(prompt || '')) {
      return JSON.stringify({ name: 'Vendor onboarding', emoji: '🤝', stages: [
        { name: 'Gather requirements', agent: 'requirements-refiner', instructions: 'List the vendor requirements in {{sources}}.' },
        { name: 'Security review', agent: 'no-such-agent', instructions: 'Review {{prev}} for security risks.' },
        { name: 'Write stories', agent: 'story-writer', instructions: 'Turn {{prev}} into user stories.' },
      ] });
    }
    return 'Test chat';
  },
};

// Stand-in Microsoft Foundry (Contoso agents): canned hosted-agent replies, no Azure. E2E_FOUNDRY=live uses the real
// project in Settings (and your az login) instead.
if (process.env.E2E_FOUNDRY !== 'live') {
  process.env.LUMEN_FOUNDRY_ENDPOINT = 'https://e2e-test.services.ai.azure.com/api/projects/e2e';
  require('../lib/foundry/auth')._setTokenSource(async () => ({ token: 'e2e', expiresAt: Date.now() + 3600_000 }));
  const fence = (result, summary) => `${summary}\n\n\`\`\`json\n${JSON.stringify(result, null, 1)}\n\`\`\``;
  const reply = (id, text, extra = []) => ({ id, status: 'completed', output: [...(text ? [{ type: 'message', content: [{ type: 'output_text', text }] }] : []), ...extra] });
  require('../lib/foundry/client')._setFetch(async (url, init) => {
    const body = JSON.parse(init.body);
    let data;
    if (Array.isArray(body.input) && body.input[0]?.type === 'mcp_approval_response') {
      data = reply('caresp_e2e_3', fence({ status: 'ok', counts: { sections: 13 } }, body.input[0].approve ? 'ICD draft for IF-CSP-NS-001: 13 sections, completeness 100%.' : 'Stopped.'));
    } else if (/interface-documentation/.test(url)) {
      data = reply('caresp_e2e_2', '', [{ type: 'mcp_approval_request', id: 'mcpr_e2e', server_label: 'langgraph', name: '__hosted_agent_adapter_interrupt__',
        arguments: JSON.stringify({ value: { type: 'contoso_approval_request', summary: 'Confirm integration pattern for IF-CSP-NS-001: Request-reply (P5 synchronous)', reviewer_group: 'Integration architects', proposals: [] } }) }]);
    } else {
      const input = JSON.parse(body.input || body.message || '{}');
      data = reply('caresp_e2e_1', fence({
        status: 'ok', counts: { functional: 2, non_functional: 1, gaps: 3 },
        guardrail_findings: [{ title: 'Section 3.2 blocked by content filter' }],
        requirement_set: { requirements: [
          { id: 'INTAKE-FR-001', statement: 'The system shall allow an applicant to submit an application online.', type: 'functional', priority: 'must' },
          { id: 'INTAKE-FR-002', statement: 'The system shall issue a confirmation number.', type: 'functional', priority: 'must' },
          { id: 'INTAKE-NFR-001', statement: 'Public pages shall meet WCAG 2.1 AA.', type: 'non_functional', priority: 'unspecified' }] },
        received: { message: input.message || null, filename: input.filename || null },
      }, 'Extracted 2 functional and 1 non-functional requirements from INTAKE. AI-drafted — pending functional lead review.'));
    }
    await new Promise((s) => setTimeout(s, 200));
    return { status: 200, text: async () => JSON.stringify(data), headers: { get: () => null } };
  });
}

require('../server');
