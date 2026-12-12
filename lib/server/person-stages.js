// Lumen server: stages a person does (plan 24, phase C). A stage `{ kind: 'person' }` has no agent and no chat: its
// instructions are shown on the run page, and once the stages it starts after are approved or skipped it waits for a
// person, who either chooses a file in the project folder or marks the stage as done with a note. Either way Lumen
// writes the stage's Markdown output, so later stages, approval stamps, kept versions, hashes, facts and output checks
// work as for any stage. The stage then goes to review and is approved like any other.
//
// The chosen file becomes the output as follows (stage.provided.how):
//   'in-place'   it is the output file itself (the person wrote it there): kept as it is
//   'copied'     a Markdown or text file: copied as it is
//   'converted'  a Word file: its text (headings, paragraphs and tables) is written as the output
//   'linked'     anything else (PDF, workbook, picture): the output names the file and its SHA-256
//   'note'       "Mark as done": the output holds the note
// For 'converted' and 'linked' the chosen file is also pinned to the chats of the stages that start after this one.
const fs = require('fs');
const path = require('path');
const store = require('../store');
const lc = require('./lifecycle');
const { audit, fileHash, textHash } = require('./run-audit');
const { clearGateOverride } = require('./gate-override');
const { clearUnapproved, labelUnapproved, stripStamp } = require('./stage-output');
const { stageDeps } = require('./conditions');
const { isPersonStage } = require('./stage-kinds');
const { inside, workspaceFile, writableFile } = require('./workspace');

const FILE_MAX = 25 * 1024 * 1024, NOTE_MAX = 4000;
const TEXT_FILE = /\.(md|markdown|txt)$/i, WORD_FILE = /\.(docx|docm)$/i;
const docxToText = (file) => require('../../tools/docx').docxToText(file);

// A note as plain text: line breaks kept, other control characters removed, ends trimmed.
const cleanNote = (text) => String(text).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').trim();
const oneLine = (text) => String(text).replace(/[\r\n]+/g, ' ').trim();
const relOf = (root, file) => path.relative(root, file).split(path.sep).join('/');

/**
 * Give a person stage its output: a file chosen in the project folder (`file`, a path relative to it or absolute), or
 * a note that marks it as done (`note`). Exactly one of them. The stage goes to review, its facts are counted in the
 * background, and autopilot (or the run this one belongs to) takes its next step afterwards.
 * @param {object} run the run as saved now (this saves it)
 * @param {string} stageId
 * @param {{ file?: string, note?: string, by: string }} given `by` is the person (the name in Settings, or "you")
 * @returns {{ run: object } | { status: number, error: string }}
 */
function provideStage(run, stageId, given = {}) {
  try { return provide(run, stageId, given); } catch (e) {
    // Word (or OneDrive) holds the output file.
    if (e.code === 'EBUSY' || e.code === 'EPERM') return { status: 409, error: `Close ${path.basename(run.stages.find((s) => s.id === stageId)?.outputPath || 'the output')} in Word and try again.` };
    throw e;
  }
}

function provide(run, stageId, { file, note, by }) {
  const pipeline = lc.runPipeline(run);
  const stage = run.stages.find((s) => s.id === stageId), def = pipeline?.stages.find((s) => s.id === stageId);
  if (!stage || !def) return { status: 404, error: 'Stage not found.' };
  if (!isPersonStage(def)) return { status: 400, error: 'Only a stage a person does takes a file or a note.' };
  if (!['pending', 'rework'].includes(stage.status)) return { status: 409, error: 'This stage already has its output. Send it back to provide another.' };
  const waiting = stageDeps(pipeline.stages, stage.id).map((d) => run.stages.find((s) => s.id === d)).filter((s) => s && !['approved', 'skipped'].includes(s.status));
  if (waiting.length) return { status: 409, error: `Approve ${waiting.map((s) => `"${lc.stageName(run, s.id)}"`).join(', ')} first.` };
  const hasFile = typeof file === 'string' && !!file.trim(), hasNote = typeof note === 'string' && !!note.trim();
  if (hasFile === hasNote) return { status: 400, error: 'Choose a file, or mark the stage as done with a note.' };
  const dir = path.dirname(stage.outputPath);
  const root = fs.realpathSync(run.workspace);
  if (!fs.existsSync(dir) || !inside(fs.realpathSync(dir), root)) return { status: 400, error: "The run's folder is missing from your project folder." };
  // Writing follows a link, so an output that is a link leading out of the project folder is refused.
  if (!writableFile(stage.outputPath, run.workspace)) return { status: 400, error: "This stage's output file leads outside your project folder. Remove it, then try again." };
  const who = oneLine(by || 'you'), at = Date.now();
  let provided;
  if (hasNote) {
    const text = cleanNote(note);
    if (text.length > NOTE_MAX) return { status: 400, error: `Keep the note to ${NOTE_MAX.toLocaleString('en')} characters or fewer.` };
    fs.writeFileSync(stage.outputPath, `# ${def.name}\n\nMarked as done by ${who} on ${new Date(at).toISOString()}.\n\n${text}\n`);
    provided = { how: 'note', by: who, at, hash: textHash(text) };
  } else {
    if (!workspaceFile(file, run.workspace)) return { status: 400, error: 'Choose an existing file in your project folder.' };
    const abs = fs.realpathSync(path.resolve(run.workspace, file));
    if (fs.statSync(abs).size > FILE_MAX) return { status: 400, error: 'Choose a file of up to 25 MB.' };
    const rel = relOf(root, abs), hash = fileHash(abs);
    const same = fs.existsSync(stage.outputPath) && fs.realpathSync(stage.outputPath) === abs;
    let how;
    if (same) how = 'in-place';
    // Another stage's approved output carries its approval stamp, which isn't this stage's: it is left out.
    else if (TEXT_FILE.test(abs)) { fs.writeFileSync(stage.outputPath, stripStamp(fs.readFileSync(abs, 'utf8'))); how = 'copied'; }
    else if (WORD_FILE.test(abs)) {
      let text;
      try { text = docxToText(abs); } catch (e) { return { status: 400, error: e.friendly ? e.message : `Lumen couldn't read "${path.basename(abs)}" as a Word file.` }; }
      fs.writeFileSync(stage.outputPath, `${text}\n`);
      how = 'converted';
    } else {
      fs.writeFileSync(stage.outputPath, `# ${def.name}\n\nThe file for this stage is "${rel}", provided by ${who} on ${new Date(at).toISOString()}.\n\nSHA-256: ${hash}\n`);
      how = 'linked';
    }
    provided = { how, by: who, at, file: rel, hash };
  }
  const inputs = lc.stageInputs(run, pipeline.stages, stage.id);
  stage.provided = provided;
  stage.status = 'review'; stage.error = ''; delete stage.loopFeedback; delete stage.carriedFrom;
  lc.clearDecision(stage); clearGateOverride(stage); lc.clearFacts(stage);
  stage.unapprovedInputs = inputs.some((s) => s.status !== 'approved' || !!s.unapprovedInputs);
  if (stage.unapprovedInputs) labelUnapproved(stage); else clearUnapproved(stage);
  lc.markCounting(run, stage);
  const saved = store.runs.save(run);
  audit(saved, 'provided', { stage: stage.id, by: who, how: provided.how, hash: provided.hash, ...(provided.file ? { file: provided.file } : {}), outputHash: fileHash(stage.outputPath) });
  lc.recountStage(run.id, stage.id, stage.conversationId).then(() => lc.advance(run.id)).catch((e) => console.error('Counting a person stage failed:', e));
  return { run: saved };
}

module.exports = { FILE_MAX, NOTE_MAX, provideStage };
