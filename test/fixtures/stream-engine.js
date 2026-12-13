// Stand-in engine for provider process tests: behaves like the Claude Code or GitHub Copilot command line (chosen by its
// arguments) without any AI. LUMEN_TEST_ENGINE picks how a turn behaves, LUMEN_TEST_ENGINE_HELP what --help lists, and
// LUMEN_TEST_ENGINE_MARK names a file that gets one line per turn started (so a test can tell the engine never ran).
const fs = require('fs');
const args = process.argv.slice(2);
const mode = process.env.LUMEN_TEST_ENGINE || 'echo';
const help = process.env.LUMEN_TEST_ENGINE_HELP || '';
const copilot = args[args.indexOf('--output-format') + 1] === 'json';
const claude = args[args.indexOf('--output-format') + 1] === 'stream-json';
const line = (o) => JSON.stringify(o) + '\n';

if (args.includes('--help')) {
  if (help === 'fail') process.exit(1);
  const text = `--session-id <id> --mcp-github-auth <server=origin>${help === 'file' ? ' --append-system-prompt-file <file>' : ''}\n`;
  setTimeout(() => process.stdout.write(text), help === 'slow' ? 700 : 0);
} else if (args.includes('--version')) {
  if (mode === 'no-version') process.exit(1); // as if it weren't installed
  console.log('1.0.107');
} else {
  if (process.env.LUMEN_TEST_ENGINE_MARK) fs.appendFileSync(process.env.LUMEN_TEST_ENGINE_MARK, `${mode}\n`);
  if (mode === 'exit-early') {
    // Rejects its options before reading the prompt, like an older version that doesn't know a flag.
    process.stderr.write("error: unknown option '--tools'\n");
    process.exit(1);
  }
  const turn = (input) => {
    if (mode === 'resume-lost' && args.includes('--resume')) {
      process.stderr.write(`No conversation found with session ID: ${args[args.indexOf('--resume') + 1]}\n`);
      process.exit(1);
    }
    const fileArg = args.indexOf('--append-system-prompt-file');
    const instructions = fileArg >= 0 ? fs.readFileSync(args[fileArg + 1], 'utf8') : null;
    const echo = JSON.stringify({ args, inputLength: input.length, instructionsLength: instructions && instructions.length, instructionsFile: fileArg >= 0 ? args[fileArg + 1] : null });
    const piece = 'é—’ résumé café ';
    if (claude) {
      let out = line({ type: 'system', subtype: 'init', session_id: 'claude-session-1' });
      if (mode === 'utf8') for (let i = 0; i < 20000; i++) out += line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: piece } } });
      else out += line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: echo } } });
      out += line({ type: 'result', is_error: false, result: '', total_cost_usd: 0, duration_ms: 1 });
      process.stdout.write(out); // one large write, as a busy engine's output arrives: the reader gets 64 KB chunks
    } else if (copilot) {
      let out = '';
      if (mode === 'session-error') out += line({ type: 'session.error', data: { message: 'Quota exceeded (429)' } });
      if (mode === 'bad-event') {
        out += line({ type: 'tool.execution_start', data: { toolCallId: 't1', toolName: 'view', arguments: 'null' } });
        out += line({ type: 'tool.execution_start', data: { toolCallId: 't2', toolName: 'view', arguments: { path: ['not', 'a', 'string'] } } });
        out += line({ type: 'tool.execution_complete', data: { toolCallId: 't2', success: true, fileEdits: { path: 'x' } } });
      }
      if (mode === 'utf8') for (let i = 0; i < 20000; i++) out += line({ type: 'assistant.message_delta', data: { messageId: 'm1', deltaContent: piece } });
      else if (mode !== 'session-error') out += line({ type: 'assistant.message', data: { messageId: 'm1', content: echo } });
      process.stdout.write(out);
    } else {
      process.stdout.write(echo); // helper completions print plain text
    }
  };
  const read = () => { let input = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (c) => { input += c; }); process.stdin.on('end', () => turn(input)); };
  if (mode === 'slow-start') setTimeout(read, 2000); // still starting up while a long prompt waits in the pipe
  else read();
}
