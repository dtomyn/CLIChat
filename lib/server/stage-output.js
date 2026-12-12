// Lumen server: Approval stamps and labels written into a lifecycle stage's output file.
const fs = require('fs');

// The approval stamp at the top of an output: "> Approved by X on DATE", plus a second "> Decision: …" line when the stage
// made a decision. Older outputs have only the first line.
const STAMP = /^> Approved by .* on .*\r?\n(?:> Decision: .*\r?\n)?(?:\r?\n)?/;
const stripStamp = (text) => text.replace(STAMP, '');

// "> Decision: No security review. Because: no personal data is stored."
function decisionLine(stage) {
  if (!stage.decision) return '';
  const oneLine = (t) => String(t).replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const reason = stage.decisionReason ? oneLine(stage.decisionReason) : '';
  return `> Decision: ${oneLine(stage.decision)}.${reason ? ` Because: ${reason}.` : ''}\n`;
}

function stampOutput(stage, approvedBy, approvedAt) {
  const contents = stripStamp(fs.readFileSync(stage.outputPath, 'utf8'));
  fs.writeFileSync(stage.outputPath, `> Approved by ${approvedBy.replace(/[\r\n]/g, ' ')} on ${new Date(approvedAt).toISOString()}\n${decisionLine(stage)}\n${contents}`);
}

function labelUnapproved(stage) {
  const text = fs.readFileSync(stage.outputPath, 'utf8');
  if (!text.includes('> Based on unapproved inputs')) fs.writeFileSync(stage.outputPath, `> Based on unapproved inputs\n\n${text}`);
}
function clearUnapproved(stage) {
  const text = fs.readFileSync(stage.outputPath, 'utf8');
  const clean = text.replace(/^> Based on unapproved inputs\r?\n(?:\r?\n)?/, '');
  if (clean !== text) fs.writeFileSync(stage.outputPath, clean);
}

module.exports = { clearUnapproved, labelUnapproved, stampOutput, stripStamp };
