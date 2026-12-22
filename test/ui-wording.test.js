// Intent 95: the words the interface rule bans must not appear in text a business user reads.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', 'public');
const BANNED = /\b(CLI|sessions?|tokens?|MCP|stdio|npm|providers?|pluggable)\b/i;
// Text that has to name one of these: Azure DevOps's own menu, the sandbox's install command to copy (intent 101), and
// the like. Only the matched words are let through; the rest of the text is still checked.
const ALLOWED = [/personal access tokens?/gi, /npm install -g --ignore-scripts @microsoft\/mxc-sdk@[\d.]+/g];

/** The text inside quotes and template literals of a script: comments and regular expressions skipped, `${…}` and
 *  `<tags …>` removed, so only words a person could read are left. */
function strings(src) {
  const out = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); i = i < 0 ? n : i + 2; continue; }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1, text = '', depth = 0;
      for (; j < n; j++) {
        const d = src[j];
        if (d === '\\') { j++; continue; }
        if (c === '`' && d === '$' && src[j + 1] === '{') { depth++; j++; text += ' '; continue; }
        if (depth) { if (d === '{') depth++; else if (d === '}') depth--; continue; }
        if (d === c) break;
        text += d;
      }
      out.push(text);
      i = j + 1; continue;
    }
    if (c === '/' && /[=(,:;!&|?{}\[\n]\s*$/.test(src.slice(Math.max(0, i - 3), i) || '=')) { // a regular expression
      let j = i + 1;
      for (; j < n && src[j] !== '\n'; j++) { if (src[j] === '\\') j++; else if (src[j] === '/') break; }
      i = j + 1; continue;
    }
    i++;
  }
  return out;
}

/** Readable text of a piece of markup or a string: tags and attribute values dropped. */
const words = (s) => s.replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;/g, ' ');
// Only text that reads like a sentence or label counts: it has a space (or is a capitalised word) and is not code.
const readable = (s) => /\s/.test(s) && !/[=;{}]|^[.#\[]/.test(s) || /^[A-Z][a-z]+$/.test(s);

function offenders(text) {
  const found = [];
  for (const raw of text) {
    const t = words(raw).replace(/\s+/g, ' ').trim();
    if (!t || !readable(t)) continue;
    const rest = ALLOWED.reduce((x, a) => x.replace(a, ' '), t);
    if (!BANNED.test(rest)) continue;
    found.push(t.slice(0, 100));
  }
  return found;
}

// Known holes: a string containing = ; { or } is treated as code and skipped, and so is one with no space
// (a lone lower-case word). Attribute values in index.html are checked (title, placeholder, aria-label, alt); those
// inside JS template strings are not, because tags are stripped before scanning.
const jsFiles = fs.readdirSync(path.join(PUBLIC, 'js')).filter((f) => f.endsWith('.js'));

test('no banned words in the text of public/js/*.js', () => {
  const bad = [];
  for (const f of jsFiles) {
    const src = fs.readFileSync(path.join(PUBLIC, 'js', f), 'utf8');
    for (const t of offenders(strings(src))) bad.push(`${f}: ${t}`);
    const attrs = [...src.matchAll(/\b(?:title|placeholder|aria-label)="([^"$]*)"/g)].map((m) => m[1]);
    for (const t of offenders(attrs)) bad.push(`${f} (attribute): ${t}`);
  }
  assert.deepEqual(bad, []);
});

test('no banned words in the text of public/index.html', () => {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const text = [...html.matchAll(/>([^<]+)</g)].map((m) => m[1]).concat([...html.matchAll(/\b(?:title|placeholder|aria-label|alt)="([^"]*)"/g)].map((m) => m[1]));
  assert.deepEqual(offenders(text), []);
});

test('the check fails when "CLI" is added to a label', () => {
  assert.equal(offenders(strings("const label = 'Open the CLI to sign in';")).length, 1);
  assert.equal(offenders(strings('const x = `<b>Your session has ended</b>`;')).length, 1);
  assert.equal(offenders(strings("const ok = 'Personal access tokens';")).length, 0);
  assert.equal(offenders(strings("const code = 'data-provider';")).length, 0);
});
