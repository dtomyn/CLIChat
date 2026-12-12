// Merges the film pipeline's recordings into one file for the tour's replay run.
const fs = require('fs');
const path = require('path');

// Film work folders, e.g. C:\...\film\.work\Lumen or C:\...\film\.work-workflow-tour\Lumen (any checkout path).
const FILM_ROOT = /[A-Za-z]:\\+(?:[^\\\s"']+\\+)*film\\+\.work[^\\]*\\+Lumen/gi;

function remap(value, targetRoot) {
  if (typeof value === 'string') return value.replace(FILM_ROOT, () => targetRoot);
  if (Array.isArray(value)) return value.map((v) => remap(v, targetRoot));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [remap(k, targetRoot), remap(v, targetRoot)]));
  return value;
}

function mergeRecordings({ sources, targetRoot, outFile }) {
  const merged = { runs: {}, completes: {} };
  const outDir = path.dirname(outFile);
  fs.mkdirSync(outDir, { recursive: true });
  for (const file of sources) {
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const bucket of ['runs', 'completes']) {
      // the keys are prompt hashes and stay as they are; only the answers inside get their paths remapped
      for (const [key, list] of Object.entries(rec[bucket] || {})) (merged[bucket][key] ||= []).push(...list.map((x) => ({ ...remap(x, targetRoot), ...(x.prompt === undefined ? {} : { prompt: x.prompt }) })));
    }
    const art = path.join(path.dirname(file), 'artifacts');
    if (fs.existsSync(art)) fs.cpSync(art, path.join(outDir, 'artifacts'), { recursive: true });
  }
  fs.writeFileSync(outFile, JSON.stringify(merged, null, 1));
  const count = (b) => Object.values(merged[b]).reduce((n, l) => n + l.length, 0);
  return { runs: count('runs'), completes: count('completes') };
}

module.exports = { mergeRecordings };
