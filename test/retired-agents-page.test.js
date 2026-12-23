// Intent 102 / 73 in the browser's shared state (public/js/state.js): an agent picker never loses the agent in use, and a
// retired agent's id means the one that took over.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// The page's modules are ES modules in a CommonJS package, so state.js (which imports nothing) is loaded from an .mjs copy.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-state-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));
async function page() {
  const file = path.join(temp, `state-${Math.random().toString(36).slice(2)}.mjs`);
  fs.copyFileSync(path.join(__dirname, '..', 'public', 'js', 'state.js'), file);
  const m = await import(pathToFileURL(file).href);
  m.setAssistants([
    { id: 'lumen', name: 'Lumen' }, { id: 'budget-controller', name: 'Budget Controller' }, { id: 'schedule-analyst', name: 'Schedule Analyst' },
    { id: 'contoso-x', name: 'X (Contoso)', foundry: { agent: 'x' } }, { id: 'contoso-y', name: 'Y (Contoso)', foundry: { agent: 'y' } }]);
  m.S.settings = {};
  m.S.retired = { 'ask-the-plan': { name: 'Ask the Plan', to: 'schedule-analyst' } };
  return m;
}
const selected = (html) => [...html.matchAll(/<option value="([^"]*)" selected>/g)].map((x) => x[1]);

test('a picker keeps a hidden Contoso agent that is in use, and offers no other', async () => {
  const m = await page();
  for (const providers of [null, [{ id: 'foundry', available: false }]]) { // before the engine check answers, and not set up
    m.S.providers = providers;
    const html = m.agentOptionsHTML('contoso-x');
    assert.deepEqual(selected(html), ['contoso-x']);
    assert.ok(!html.includes('contoso-y'));
  }
  assert.ok(!m.agentOptionsHTML('lumen').includes('contoso-'), 'not in use: still hidden');
});

test('a picker shows the agent that took over for a retired id, and keeps an id it does not know', async () => {
  const m = await page();
  m.S.providers = [];
  assert.deepEqual(selected(m.agentOptionsHTML('ask-the-plan')), ['schedule-analyst']);
  assert.deepEqual(selected(m.agentOptionsHTML('deleted-agent')), ['deleted-agent']);
  assert.deepEqual(selected(m.agentOptionsHTML(undefined)), []);
});

test('a Contoso chat counts as a Foundry chat only while the project address is set', async () => {
  const m = await page();
  const contoso = m.S.assistants.find((a) => a.id === 'contoso-x'), lumen = m.S.assistants.find((a) => a.id === 'lumen');
  assert.equal(m.runsInFoundry(contoso), false);
  m.S.settings = { foundry: { endpoint: 'https://a.services.ai.azure.com/api/projects/p' } };
  assert.equal(m.runsInFoundry(contoso), true);
  assert.equal(m.runsInFoundry(lumen), false);
  m.S.providers = [{ id: 'foundry', available: false, configured: true }]; // set up, but the sign-in ran out: still sent there
  assert.equal(m.runsInFoundry(contoso), true);
  m.S.providers = [{ id: 'foundry', available: false }]; // the engine check has the last word, for example on a wrong address
  assert.equal(m.runsInFoundry(contoso), false);
});
