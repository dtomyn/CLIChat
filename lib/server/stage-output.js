// Lumen server: Approval stamps and labels written into a lifecycle stage's output file.
const fs = require('fs');

// The approval stamp at the top of an output: "> Approved by X on DATE", plus a second "> Decision: …" line when the stage
// made a decision. Older outputs have only the first line. Autopilot (plan 22) writes "> Approved automatically on DATE
// (autopilot started by X)" as the first line instead.
const STAMP = /^> Approved (?:by .* on .*|automatically on [^\r\n]*)\r?\n(?:> Decision: .*\r?\n)?(?:\r?\n)?/;
const stripStamp = (text) => text.replace(STAMP, '');

// "> Decision: No security review. Because: no personal data is stored."
function decisionLine(stage) {
  if (!stage.decision) return '';
  const oneLine = (t) => String(t).replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const reason = stage.decisionReason ? oneLine(stage.decisionReason) : '';
  return `> Decision: ${oneLine(stage.decision)}.${reason ? ` Because: ${reason}.` : ''}\n`;
}

// The first stamp line: a person's approval, or autopilot's (`auto`), naming the person who started autopilot.
function approvalLine(approvedBy, approvedAt, auto = false) {
  const who = String(approvedBy).replace(/[\r\n]/g, ' '), at = new Date(approvedAt).toISOString();
  return auto ? `> Approved automatically on ${at} (autopilot started by ${who})` : `> Approved by ${who} on ${at}`;
}

function stampOutput(stage, approvedBy, approvedAt, { auto = false } = {}) {
  const contents = stripStamp(fs.readFileSync(stage.outputPath, 'utf8'));
  fs.writeFileSync(stage.outputPath, `${approvalLine(approvedBy, approvedAt, auto)}\n${decisionLine(stage)}\n${contents}`);
}

// The note at the top of an output copied from an approved version of an earlier run (re-baselining, plan 26):
// "> Carried forward from an approved version: "<run>" version <n>, approved by <name> on <ISO time>."
const CARRIED_PREFIX = '> Carried forward from an approved version';
function carriedLine(runName, version, approvedBy, approvedAt, auto = false) {
  const one = (t) => String(t).replace(/[\r\n]/g, ' ');
  return `${CARRIED_PREFIX}: "${one(runName)}" version ${Number(version) || 1}, approved ${auto ? 'automatically (autopilot started by ' : 'by '}${one(approvedBy)}${auto ? ')' : ''} on ${new Date(approvedAt).toISOString()}.`;
}
// An output without the carried-forward note at its top (and the blank line after it).
function stripCarried(text) {
  if (!text.startsWith(CARRIED_PREFIX)) return text;
  const end = text.indexOf('\n');
  if (end < 0) return '';
  const rest = text.slice(end + 1);
  return rest.startsWith('\r\n') ? rest.slice(2) : rest.startsWith('\n') ? rest.slice(1) : rest;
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

module.exports = { CARRIED_PREFIX, approvalLine, carriedLine, clearUnapproved, labelUnapproved, stampOutput, stripCarried, stripStamp };
