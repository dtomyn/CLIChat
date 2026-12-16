// Lumen front-end: plain-language wording for the AI engine (no imports, so tests can load it as is).
// The engines say what is wrong in `problem` ('missing' | 'old' | 'signedOut' | 'other') and how to fix it in
// `steps` ([{ text, command? }]); the sentences and the numbered list are written here.

/** The one sentence a card shows for an engine that is not ready. An engine that gives only a `message` keeps it. */
function problemSentence(p) {
  const name = p.name || 'This AI engine';
  switch (p.problem) {
    case 'missing': return `${name} isn't set up on this computer yet. You, or your IT team, can set it up in a few minutes.`;
    case 'old': return `${name} is out of date${p.version ? ` (${p.version})` : ''}. You, or your IT team, can update it in a few minutes.`;
    case 'signedOut': return `You're signed out of ${name}. Signing in again takes a minute.`;
    default: return p.message || p.description || '';
  }
}

const hasSteps = (p) => !p.available && Array.isArray(p.steps) && p.steps.length > 0;

/** The set-up steps as plain numbered text, ready to paste into an email or a ticket. */
function stepsText(p) {
  const lines = [`How to set up ${p.name} on this computer`, ''];
  (p.steps || []).forEach((s, i) => {
    lines.push(`${i + 1}. ${s.text}`);
    if (s.command) lines.push(`   ${s.command}`);
  });
  lines.push('', 'When you are done, open Lumen > Settings and choose Check again.');
  return lines.join('\n');
}

/**
 * Sorts a reply's error text into a few plain causes: { title, next }, or null when it is none of them (the text is then
 * shown as it is). The engine's own text is kept by the caller, under "Show details".
 */
function classifyError(text, engine = 'the AI engine') {
  const e = String(text || '');
  if (!e || /microsoft 365/i.test(e)) return null;
  // Only the engines' own signals count: a tool's message that happens to say "not found" or "policy" is left as it is.
  if (/no authentication|not (logged|signed) in|isn't signed in|please run \/login|\/login\b|\b401\b|\bunauthori[sz]ed\b|invalid api key|authentication[_ ](failed|error)/i.test(e)) {
    return { title: `You're signed out of ${engine}.`, next: 'Sign in again on this computer, then open Settings and choose Check again.' };
  }
  if (/can't use GitHub Copilot|copilot subscription|subscription (is )?(required|inactive|expired)|\b403\b.*(forbidden|copilot|access)|(forbidden|access denied).*\b403\b/i.test(e)) {
    return { title: `Your account can't use ${engine} on this computer.`, next: 'Ask your IT team to check your access or licence.' };
  }
  if (/usage limit|rate[ _-]?limit(ed)?|too many requests|\b429\b|\boverloaded(_error)?\b|\b529\b|quota (exceeded|reached)|exceeded your .*quota/i.test(e)) {
    return { title: `The usage limit for ${engine} was reached, or it is busy.`, next: 'Try again in a few minutes.' };
  }
  if (/\b(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b|getaddrinfo|fetch failed|network (error|is unreachable)|unable to connect|no internet/i.test(e)) {
    return { title: "Lumen couldn't reach the internet.", next: 'Check your connection, then try again.' };
  }
  if (/spawn .*ENOENT|\bENOENT\b.*(claude|copilot)|(claude|copilot)(\.exe|\.cmd)?'? is not recognized|^Could not start (Claude|Copilot|GitHub Copilot)/i.test(e)) {
    return { title: `${engine} could not be started.`, next: 'Open Settings and choose Check again.' };
  }
  if (/^(Claude|Copilot|GitHub Copilot) exited with code \d+/i.test(e)) {
    return { title: `${engine} stopped unexpectedly.`, next: 'Try again. If it keeps happening, open Settings and choose Check again.' };
  }
  return null;
}

export { classifyError, hasSteps, problemSentence, stepsText };
