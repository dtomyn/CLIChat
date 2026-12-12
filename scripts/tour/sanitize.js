// Scrubs a build machine's identity out of captured server responses and prepares the app page for the static site.
const fs = require('fs');
const path = require('path');

const NEW_ROOT = 'C:\\Users\\Alex\\OneDrive\\Lumen';
const NEW_USER = 'alex';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Matches a root written with either separator style, plus the rest of that path (up to whitespace, a quote or the end).
function rootPattern(root) {
  const parts = String(root).split(/[\\/]+/).filter(Boolean).map(esc);
  return new RegExp(`${parts.join('[\\\\/]+')}((?:[\\\\/][^\\s"'<>|]*)?)`, 'gi');
}

// Accepts parsed values or raw JSON text (JSON-escaped backslashes stay escaped, so the text still parses).
// `root` is a folder or a list of them; each is a path (replaced by NEW_ROOT) or { path, to } (replaced by `to`).
function sanitize(value, { root, osUser }) {
  const roots = (Array.isArray(root) ? root : [root]).filter(Boolean)
    .map((r) => (typeof r === 'string' ? { path: r, to: NEW_ROOT } : r)).filter((r) => r.path)
    // longer roots first, so a root nested inside another is never half-replaced
    .sort((a, b) => b.path.length - a.path.length).map((r) => ({ re: rootPattern(r.path), to: r.to }));
  const userRe = osUser ? new RegExp(`\\b${esc(osUser)}\\b`, 'gi') : null;
  const str = (s) => {
    for (const { re, to } of roots) s = s.replace(re, (m, rest) => { const out = to + rest.replace(/[\\/]+/g, '\\'); return m.includes('\\\\') ? out.replace(/\\/g, '\\\\') : out; });
    return userRe ? s.replace(userRe, NEW_USER) : s;
  };
  const walk = (v) => {
    if (typeof v === 'string') return str(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [str(k), walk(x)]));
    return v;
  };
  const out = walk(value);
  if (out && typeof out === 'object' && !Array.isArray(out) && typeof out.user === 'string') out.user = NEW_USER;
  return out;
}

// `allow` lists strings (the repo owner's public GitHub address) that are removed from the text before matching.
function findLeaks(siteDir, needles, { allow = [] } = {}) {
  const hits = [];
  const allowRe = allow.length ? new RegExp(allow.map(esc).join('|'), 'gi') : null;
  const lower = needles.map((n) => n.toLowerCase());
  const visit = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { visit(full); continue; }
      let text = fs.readFileSync(full).toString('latin1').toLowerCase();
      if (allowRe) text = text.replace(allowRe, '');
      const rel = path.relative(siteDir, full).split(path.sep).join('/');
      lower.forEach((n, i) => { if (n && text.includes(n)) hits.push(`${rel}: ${needles[i]}`); });
    }
  };
  visit(siteDir);
  return hits;
}

// The app page is served from site/app/, with the tour layer one folder up in site/tour/.
function rewriteAppHtml(html) {
  let out = html.replace(/\b(href|src)="\/(?!\/)/g, '$1="');
  out = out.replace('</head>', '  <link rel="stylesheet" href="../tour/tour.css">\n</head>');
  const main = /<script\b[^>]*\bsrc="js\/main\.js"[^>]*><\/script>/;
  if (!main.test(out)) throw new Error('rewriteAppHtml: js/main.js script tag not found');
  return out.replace(main, (m) => `<script type="module" src="../tour/shim.js"></script>\n  ${m}`);
}

module.exports = { sanitize, findLeaks, rewriteAppHtml, NEW_ROOT, NEW_USER };
