'use strict';
// The "New to this program? Start here" card on Home (plan 31, intent 100): hidden per folder, older settings with one
// flag for every folder still respected, a permanent "New here?" link on Home, and "Show on Home" on the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// The page module imports browser-only modules: load its source with those imports replaced by stand-ins.
const STUBS = `const $ = () => null; const api = async () => ({ show: true }); const baseName = (p) => String(p || '').split(/[\\\\/]/).pop();
const esc = (s) => String(s ?? ''); const toast = () => {}; const S = globalThis.__obS; const go = () => {}; const setNav = () => {};
const icon = () => ''; const sendMessage = () => {}; const saveSettings = async () => {};`;
async function load(settings) {
  globalThis.__obS = { settings, view: 'home', assistants: [] };
  const src = fs.readFileSync(path.join(ROOT, 'public', 'js', 'onboarding-path.js'), 'utf8').replace(/^import [^;]+;$/gm, '');
  return import(`data:text/javascript;base64,${Buffer.from(`${STUBS}\n${src}\n//${Math.random()}`).toString('base64')}`);
}

test('the card is hidden per folder; Hide and Show change only that folder', async () => {
  const m = await load({ workspace: 'C:\\Notebook\\Permit', onboardingCardHiddenFor: ['C:/Notebook/Other'] });
  assert.equal(m.cardHidden('C:\\Notebook\\Permit'), false);
  assert.equal(m.cardHidden('c:\\notebook\\other\\'), true, 'the same folder written another way');
  assert.deepEqual(m.hideCardPatch('C:\\Notebook\\Permit'), { onboardingCardHidden: false, onboardingCardHiddenFor: ['C:/Notebook/Other', 'C:\\Notebook\\Permit'] });
  assert.deepEqual(m.showCardPatch('C:\\Notebook\\Other'), { onboardingCardHidden: false, onboardingCardHiddenFor: [] });
});

test('older settings: the one flag hides the card in every folder until it is shown again', async () => {
  const m = await load({ workspace: 'C:\\Notebook\\Permit', onboardingCardHidden: true });
  assert.equal(m.cardHidden('C:\\Notebook\\Permit'), true);
  assert.equal(m.cardHidden('D:\\Elsewhere'), true);
  assert.equal(m.homeCardHTML(), '<div id="obHomeCard"></div>');
  assert.deepEqual(m.showCardPatch('C:\\Notebook\\Permit'), { onboardingCardHidden: false, onboardingCardHiddenFor: [] });
  // A list that is not a list of folders (hand-edited) is ignored.
  const odd = await load({ workspace: 'C:\\N', onboardingCardHiddenFor: 'C:\\N' });
  assert.equal(odd.cardHidden('C:\\N'), false);
});

test('Home always has a "New here?" link, and the page offers "Show on Home" when the card is hidden here', () => {
  const home = fs.readFileSync(path.join(ROOT, 'public', 'js', 'home.js'), 'utf8');
  assert.match(home, /<a href="#\/onboarding" data-go="onboarding"[^>]*>New here\?<\/a>/);
  assert.match(home, /hideCardPatch\(/);
  assert.doesNotMatch(home, /onboardingCardHidden: true/);
  const page = fs.readFileSync(path.join(ROOT, 'public', 'js', 'onboarding-path.js'), 'utf8');
  assert.match(page, /data-ob-show-card/);
  assert.match(page, /Show on Home/);
});
