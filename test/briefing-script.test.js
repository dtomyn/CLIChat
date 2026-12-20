const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const status = require('../tools/status');
const governance = require('../tools/governance');
const { buildStatusBriefing, buildDecisionBriefing, checkSpoken, templates } = require('../tools/briefing/script');
const { DEFAULT_SAY, spoken } = require('../tools/briefing/say');

const ROOT = path.join(__dirname, '..');
const DEMO = path.join(ROOT, 'demo');
const ADRS = path.join(ROOT, 'samples', 'aidlc', 'Architecture', 'ADRs');
const words = (s) => String(s).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

let model;
async function demoModel() {
  model ??= await status.buildModel(path.join(DEMO, 'Contoso CRM Migration.xml'), { raid: path.join(DEMO, 'CRM Migration - RAID Log.xlsx') });
  return structuredClone(model);
}

test('executive has the expected slides in order', async () => {
  const b = buildStatusBriefing(await demoModel(), { audience: 'executive' });
  const ids = b.slides.map((s) => s.id);
  assert.deepEqual(ids.slice(0, 2), ['title', 'rag']);
  assert.equal(ids.at(-1), 'close');
  assert.ok(ids.length <= 7, ids.join(', '));
  assert.equal(b.schemaVersion, 1);
  assert.equal(b.kind, 'status');
  assert.equal(b.audience, 'executive');
  assert.equal(b.project, 'Contoso CRM Migration');
  assert.equal(b.statusDate, '2026-10-23');
  assert.deepEqual(b.sources, model.provenance.sources);
  // The demo has no earlier plan version, so "changes" is dropped and says why.
  assert.ok(b.dropped.some((d) => d.slide === 'changes'));
  const risks = b.slides.find((s) => s.id === 'risks');
  assert.ok(risks.bullets.some((x) => x.source?.ref === 'Risks!A3'), 'the top risk cites its RAID cell');
});

test('every spoken number is a fact', async () => {
  const m = await demoModel();
  for (const audience of ['executive', 'team']) {
    for (const language of ['en', 'fr']) {
      const b = buildStatusBriefing(m, { audience, language });
      for (const s of b.slides) {
        const r = checkSpoken(s.say, s.facts);
        assert.ok(r.ok, `${audience}/${language}/${s.id}: ${r.unknown.join(', ')} in "${s.say}"`);
        assert.equal(s.sayFrom, 'template');
      }
    }
  }
});

test('within two minutes of words', async () => {
  const m = await demoModel();
  for (const audience of ['executive', 'team']) {
    for (const language of ['en', 'fr']) {
      const b = buildStatusBriefing(m, { audience, language });
      const total = b.slides.reduce((n, s) => n + words(s.say), 0);
      assert.ok(total <= 330, `${audience}/${language}: ${total} words`);
      for (const s of b.slides) assert.ok(words(s.say) <= 55, `${audience}/${language}/${s.id}: ${words(s.say)} words`);
    }
  }
});

test('long lists are cut to fit, and the cut is said without new numbers', async () => {
  const m = await demoModel();
  const long = (i) => `Workstream ${i} integration with the regional finance and customer service platforms, Owner's "go/no-go" $5k`;
  m.changesSinceLast = {
    comparedWith: '2026-10-16',
    items: Array.from({ length: 8 }, (_, i) => ({ id: 50 + i, task: long(i + 1), change: `finish 2026-11-0${i + 1} → 2026-11-1${i + 1} (+${i + 5} days)`, source: { type: 'plan', ref: `task #${50 + i}` } })),
  };
  m.risks = m.risks.map((r) => ({ ...r, title: `${r.title} ${long(1)}` }));
  for (const language of ['en', 'fr']) {
    const b = buildStatusBriefing(m, { audience: 'executive', language });
    const total = b.slides.reduce((n, s) => n + words(s.say), 0);
    assert.ok(total <= 330, `${language}: ${total} words`);
    for (const s of b.slides) {
      assert.ok(words(s.say) <= 55, `${language}/${s.id}: ${words(s.say)} words`);
      const r = checkSpoken(s.say, s.facts);
      assert.ok(r.ok, `${language}/${s.id}: ${r.unknown.join(', ')}`);
    }
    const changes = b.slides.find((s) => s.id === 'changes');
    assert.equal(changes.bullets.length, 6); // top 5 and "3 more in the report"
    assert.match(changes.bullets.at(-1).text, /3/);
    assert.match(changes.say, language === 'en' ? /The rest are on screen and in the report\./ : /Le reste est à l’écran et dans le rapport\./);
    assert.match(changes.bullets[0].text, /Owner's "go\/no-go" \$5k/);
  }
});

test('rejectsUnknownNumber', async () => {
  const m = await demoModel();
  assert.notEqual(m.schedule.slipWorkingDays, 12);
  const b = buildStatusBriefing(m, { audience: 'executive', narrative: { rag: 'We are about 12 days late.' } });
  const rag = b.slides.find((s) => s.id === 'rag');
  assert.equal(rag.sayFrom, 'template');
  assert.doesNotMatch(rag.say, /12 days/);
  assert.deepEqual(b.rejected, [{ slide: 'rag', unknown: ['12'] }]);
});

test('acceptsToneWithoutNumbers', async () => {
  const b = buildStatusBriefing(await demoModel(), { audience: 'executive', narrative: { rag: 'Delivery is holding, with one concern.' } });
  const rag = b.slides.find((s) => s.id === 'rag');
  assert.equal(rag.sayFrom, 'narrative');
  assert.match(rag.say, /^Delivery is holding, with one concern\. /);
  assert.ok(checkSpoken(rag.say, rag.facts).ok);
  assert.deepEqual(b.rejected, []);
});

test('emptySectionsDropped', async () => {
  const m = await demoModel();
  Object.assign(m, { risks: [], issues: [], milestones: [], decisions: [], changesSinceLast: null });
  m.ai.decisionsNeeded = [];
  const b = buildStatusBriefing(m, { audience: 'executive' });
  const ids = b.slides.map((s) => s.id);
  for (const id of ['title', 'rag', 'close']) assert.ok(ids.includes(id), id);
  const dropped = b.dropped.map((d) => d.slide);
  for (const id of ['risks', 'milestones', 'decisions']) assert.ok(dropped.includes(id), id);
  assert.ok(b.dropped.every((d) => d.reason && typeof d.reason === 'string'));
});

test('spokenAcronyms', () => {
  assert.equal(spoken('RAID shows UAT slip on BR-12', DEFAULT_SAY), 'raid shows U A T slip on B R 12');
  assert.equal(spoken('UAT sign-off on 22 Dec', DEFAULT_SAY), 'U A T sign-off on 22 December');
  assert.equal(spoken('Decided 14 Oct. Next', DEFAULT_SAY), 'Decided 14 October. Next'); // the full stop stays
  assert.equal(spoken('Q3 go-live', { ...DEFAULT_SAY, Q3: 'the third quarter' }), 'the third quarter go-live'); // settings override
  assert.equal(spoken('RAIDS and the UATs stay', DEFAULT_SAY), 'RAIDS and the UATs stay'); // whole words only
});

test('checkSpoken normalises numbers, dates and spoken IDs', () => {
  assert.ok(checkSpoken('Cost is 1200 by Dec 14.', ['1,200', '14 Dec']).ok);
  assert.ok(checkSpoken('Owner of R 2 and B R 12.', ['R-02', 'BR-12']).ok);
  assert.deepEqual(checkSpoken('R-03 slipped 4 days on 15 Dec.', ['R-02', '14 Dec']).unknown, ['R-03', '4', '15 Dec']);
});

test('French templates carry the draft label', async () => {
  const b = buildStatusBriefing(await demoModel(), { audience: 'executive', language: 'fr' });
  const close = b.slides.at(-1);
  assert.match(close.say, /Ébauche générée automatiquement/);
  assert.equal(typeof templates.fr.close, 'function');
  assert.equal(typeof templates.en.rag, 'function');
});

test('decision briefing', async () => {
  const adrs = governance.readAdrs(ADRS, { root: path.join(ROOT, 'samples', 'aidlc') });
  const raid = await status.readRaid(path.join(DEMO, 'CRM Migration - RAID Log.xlsx'));
  const b = buildDecisionBriefing({ raid, adrs, since: '2000-01-01' });
  assert.equal(b.kind, 'decisions');
  assert.equal(b.slides[0].id, 'title');
  assert.equal(b.slides.at(-1).id, 'close');
  const decided = b.slides.filter((s) => /^decisions-\d$/.test(s.id));
  assert.ok(decided.length >= 1 && decided.length <= 3);
  assert.ok(decided.some((s) => s.bullets.some((x) => /^Architecture\/ADRs\/ADR-\d+.*\.md$/.test(x.source?.ref || ''))));
  // Only Accepted ADRs: the superseded ADR-002 is left out.
  assert.ok(!decided.some((s) => s.bullets.some((x) => /ADR-002/.test(x.text))));
  for (const s of b.slides) assert.ok(checkSpoken(s.say, s.facts).ok, `${s.id}: ${s.say}`);
});

test('decision briefing: only decided RAID decisions, and "decided" only with a decided date', () => {
  const raid = [
    { kind: 'decision', id: 'DEC-1', title: 'Phased go-live', owner: 'Steering committee', status: 'Approved', open: true, date: '2026-09-24', dueDate: null, source: { type: 'raid', ref: 'Decisions!A2' } },
    { kind: 'decision', id: 'DEC-2', title: 'No mobile app', owner: '', status: '', open: true, date: '2026-09-25', dueDate: null, source: { type: 'raid', ref: 'Decisions!A3' } },
    { kind: 'decision', id: 'DEC-3', title: 'Use middleware', owner: 'Elena', status: 'Closed', open: false, dueDate: '2026-10-09', source: { type: 'raid', ref: 'Decisions!A4' } },
    { kind: 'risk', id: 'R-1', title: 'Vendor late', status: 'Open', open: true, dueDate: '2026-10-01', source: { type: 'raid', ref: 'Risks!A2' } },
  ];
  const all = buildDecisionBriefing({ raid, statusDate: '2026-10-30' });
  const bullets = all.slides.flatMap((s) => s.bullets.map((b) => b.text));
  const says = all.slides.map((s) => s.say).join(' ');
  assert.ok(bullets.some((t) => /^DEC-1 Phased go-live \(decided 24 Sep, by Steering committee\)$/.test(t)), bullets.join(' | '));
  assert.ok(!bullets.some((t) => /DEC-2|R-1/.test(t)), 'an open decision is not a decision taken');
  assert.ok(bullets.some((t) => /^DEC-3 Use middleware \(by Elena\)$/.test(t)), 'a due date is never said as the decided date');
  assert.doesNotMatch(says, /9 October/);
  for (const s of all.slides) assert.ok(checkSpoken(s.say, s.facts).ok, `${s.id}: ${s.say}`);
  const since = buildDecisionBriefing({ raid, since: '2026-01-01', statusDate: '2026-10-30' });
  assert.deepEqual(since.slides.flatMap((s) => s.bullets.map((b) => b.text)).filter((t) => /^DEC-/.test(t)).map((t) => t.split(' ')[0]), ['DEC-1']);
});

test('AI-written decisions needed are shown, but spoken only without new numbers, and are never facts', async () => {
  const m = await demoModel();
  m.ai.decisionsNeeded = ['Approve 3 extra SMEs for 14 days', 'Confirm the phased go-live'];
  for (const language of ['en', 'fr']) {
    const b = buildStatusBriefing(m, { audience: 'executive', language });
    const s = b.slides.find((x) => x.id === 'decisions');
    assert.deepEqual(s.bullets.map((x) => x.text), ['Approve 3 extra SMEs for 14 days', 'Confirm the phased go-live']);
    assert.ok(s.bullets.every((x) => x.source?.type === 'ai'));
    assert.deepEqual(s.facts, []);
    assert.doesNotMatch(s.say, /Approve|14|3/);
    assert.match(s.say, /Confirm the phased go-live/);
    assert.ok(checkSpoken(s.say, s.facts).ok, s.say);
  }
  m.ai.decisionsNeeded = ['Approve 3 extra SMEs'];
  const only = buildStatusBriefing(m, { audience: 'executive' }).slides.find((x) => x.id === 'decisions');
  assert.equal(only.say, 'The decisions needed are on screen.');
  // A narrative can't borrow the AI line's numbers either.
  const n = buildStatusBriefing(m, { audience: 'executive', narrative: { decisions: 'We need 3 more people.' } });
  assert.deepEqual(n.rejected, [{ slide: 'decisions', unknown: ['3'] }]);
});

// ------------------------------------------------------------------ wav and captions (plan 30, task 2)
const wav = require('../tools/briefing/wav');
const { toVtt, toSrt } = require('../tools/briefing/captions');

test('durationOfSilence', () => {
  assert.ok(Math.abs(wav.duration(wav.silence(2.5)) - 2.5) < 0.001);
  assert.ok(Math.abs(wav.duration(wav.silence(1, { rate: 16000 })) - 1) < 0.001);
});

test('durationSkipsExtraChunks', () => {
  const s = wav.silence(1.5);
  const list = Buffer.concat([Buffer.from('LIST'), Buffer.from([5, 0, 0, 0]), Buffer.from('abcde'), Buffer.from([0])]); // odd size, padded
  const withList = Buffer.concat([s.subarray(0, 36), list, s.subarray(36)]);
  withList.writeUInt32LE(withList.length - 8, 4);
  assert.ok(Math.abs(wav.duration(withList) - 1.5) < 0.001);
  assert.throws(() => wav.duration(Buffer.from('nope')), /Not a WAV/);
});

test('vttCuesRunBackToBack', () => {
  const briefing = {
    slides: [
      { id: 'a', seconds: 4, text: 'First slide line.', bullets: [{ text: 'Not this' }], say: 'Spoken one.' },
      { id: 'b', seconds: 6, text: 'Second slide, first sentence. Second sentence here too.', say: 'Spoken two. Spoken three.' },
    ],
  };
  const vtt = toVtt(briefing);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  const times = [...vtt.matchAll(/^(\S+) --> (\S+)$/gm)];
  assert.equal(times.length, 3);
  assert.deepEqual(times[0].slice(1), ['00:00:00.000', '00:00:04.000']);
  assert.equal(times[1][1], '00:00:04.800');
  assert.equal(times[1][2], times[2][1]);
  assert.equal(times[2][2], '00:00:10.800');
  assert.ok(vtt.includes('Second sentence here too.'));
  assert.ok(!vtt.includes('Spoken'));
  const srt = toSrt(briefing);
  assert.ok(srt.startsWith('1\n00:00:00,000 --> 00:00:04,000\n'));
  assert.ok(srt.includes('3\n') && srt.includes('00:00:10,800'));
});

test('slide text is the written narration and captions follow it', async () => {
  const m = await demoModel();
  const b = buildStatusBriefing(m, { audience: 'executive', narrative: { rag: 'The UAT work is on track.' } });
  for (const sl of b.slides) assert.ok(sl.text && sl.say, sl.id);
  const rag = b.slides.find((s) => s.id === 'rag');
  assert.ok(rag.text.startsWith('The UAT work is on track.'));
  assert.ok(rag.say.startsWith('The U A T work is on track.'));
  assert.ok(!rag.text.includes('U A T'));
  b.slides.forEach((s) => { s.seconds = 5; });
  const vtt = toVtt(b);
  assert.ok(vtt.includes('The UAT work is on track.'));
  assert.ok(!vtt.includes('U A T'));
});

test('missing seconds are estimated from the spoken words', () => {
  const { slideSeconds } = require('../tools/briefing/captions');
  assert.equal(slideSeconds({ seconds: 3, say: 'x' }), 3);
  assert.equal(slideSeconds({ say: 'Hi there.' }), 2);
  assert.equal(slideSeconds({ say: Array(75).fill('word').join(' ') }), 30);
  const vtt = toVtt({ slides: [{ id: 'a', text: 'One line.', say: 'One line.' }] });
  assert.match(vtt, /00:00:00\.000 --> 00:00:02\.000/);
});

// ------------------------------------------------------------------ the ten-minute version as a video (plan 31, task 7)
const fs = require('node:fs');
const os = require('node:os');
const onboarding = require('../tools/onboarding');
const { buildOnboardingBriefing, LIMITS, ONBOARDING_LIMITS } = require('../tools/briefing/script');

const obTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-onboarding-briefing-'));
test.after(() => fs.rmSync(obTemp, { recursive: true, force: true }));

// The CRM demo has no PID or Ways of Working; this copy adds short ones so every slide of the kind has its section.
function fullCrmDemo() {
  const root = path.join(obTemp, 'crm-full');
  if (fs.existsSync(root)) return root;
  fs.cpSync(DEMO, root, { recursive: true });
  fs.mkdirSync(path.join(root, 'Knowledge'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Knowledge', 'PID - Contoso CRM Migration.md'), [
    '# Contoso CRM Migration — Project Initiation Document', '', '## 1. Purpose', 'Move sales onto one CRM.', '',
    '## 2. Objectives', 'One customer record.', '', '## 3. Scope', 'Enterprise and SMB sales.', '',
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'Knowledge', 'Ways of Working - CRM.md'), [
    '# Ways of Working — CRM', '', '## Ceremonies', 'Two-week sprints.', '', '## Definition of Ready', '- Acceptance criteria agreed', '- Sized at 8 points or less', '',
    '## Definition of Done', '- Tested in UAT', '',
  ].join('\n'));
  return root;
}

test('onboarding briefing', async () => {
  const pack = await onboarding.buildPack(fullCrmDemo(), { role: 'ba' });
  const b = buildOnboardingBriefing(pack, { language: 'en' });
  assert.deepEqual(b.slides.map((s) => s.id), ['title', 'purpose', 'dates', 'how-we-work', 'decisions', 'people', 'path', 'close']);
  assert.equal(b.schemaVersion, 1);
  assert.equal(b.kind, 'onboarding');
  assert.equal(b.project, 'Contoso CRM Migration');
  assert.equal(b.role, 'ba');
  assert.equal(b.roleName, 'Business analyst');
  assert.equal(b.statusDate, pack.builtAt.slice(0, 10));
  for (const s of b.slides) {
    const r = checkSpoken(s.say, s.facts);
    assert.ok(r.ok, `${s.id}: ${r.unknown.join(', ')} in "${s.say}"`);
    assert.ok(words(s.say) <= ONBOARDING_LIMITS.slideWords, `${s.id}: ${words(s.say)} words`);
  }
  const total = b.slides.reduce((n, s) => n + words(s.say), 0);
  assert.ok(total <= 600, `${total} words`);
  // Every fact on a content slide cites where it was found in the pack.
  for (const s of b.slides.filter((x) => !['title', 'close'].includes(x.id))) {
    for (const x of s.bullets.filter((y) => !/more in the ten-minute version/.test(y.text))) {
      if (s.id === 'path' && /Not in this notebook yet/.test(x.text)) continue;
      assert.ok(x.source?.ref, `${s.id}: "${x.text}" has a source`);
    }
  }
  const dates = b.slides.find((s) => s.id === 'dates');
  assert.ok(dates.bullets.some((x) => /^Go-live: 5 Jan 2027/.test(x.text) && x.source.ref === 'Contoso CRM Migration.xml, Task 39'), JSON.stringify(dates.bullets));
  assert.match(dates.say, /Go-live, 5 January 2027/);
  // People: names and what they own. Contact details are covered by the deck tests (a saved pack with an email and
  // phone added) and by the narrative test below; the demo itself has none.
  const people = b.slides.find((s) => s.id === 'people');
  assert.match(people.say, /Marcus Lee, Business analysis/);
  assert.deepEqual(b.dropped, []);
  assert.deepEqual(b.rejected, []);
  assert.ok(b.sources.some((x) => x.file === 'Contoso CRM Migration.xml'));
});

test('onboarding briefing: sections the pack could not fill are dropped and say why', async () => {
  const pack = await onboarding.buildPack(DEMO, { role: 'ba' }); // no PID or Ways of Working in the CRM demo
  const b = buildOnboardingBriefing(pack);
  const ids = b.slides.map((s) => s.id);
  assert.deepEqual(ids, ['title', 'dates', 'decisions', 'people', 'path', 'close']);
  assert.deepEqual(b.dropped.map((d) => d.slide), ['purpose', 'how-we-work']);
  assert.ok(b.dropped.every((d) => typeof d.reason === 'string' && d.reason.length > 10));
  assert.ok(!b.slides.some((s) => /Not found in this notebook/.test(s.say)));
  for (const s of b.slides) assert.ok(checkSpoken(s.say, s.facts).ok, `${s.id}: ${s.say}`);
});

test('onboarding briefing: a written summary is spoken only when its numbers are facts', async () => {
  const pack = await onboarding.buildPack(DEMO, { role: 'ba' });
  const dates = pack.sections.find((s) => s.id === 'dates');
  const decisions = pack.sections.find((s) => s.id === 'decisions');
  dates.summary = { text: 'Go-live slipped by 12 days.', label: 'Summary written by Lumen' };
  decisions.summary = { text: 'The big choices are already made.', label: 'Summary written by Lumen' };
  const b = buildOnboardingBriefing(pack);
  const d = b.slides.find((s) => s.id === 'dates');
  assert.equal(d.sayFrom, 'template');
  assert.doesNotMatch(d.say, /12 days/);
  const dec = b.slides.find((s) => s.id === 'decisions');
  assert.equal(dec.sayFrom, 'narrative');
  assert.match(dec.say, /^The big choices are already made\. /);
  assert.deepEqual(b.rejected, [{ slide: 'dates', unknown: ['12'] }]);
});

test('onboarding limits are the kind\'s own; the status limits are unchanged', () => {
  assert.deepEqual(LIMITS, { slideWords: 55, totalWords: 330, slides: 7 });
  assert.equal(ONBOARDING_LIMITS.slides, 8);
  assert.equal(ONBOARDING_LIMITS.totalWords, 600);
});

test('onboarding briefing in French keeps the draft label and checks every number', async () => {
  const pack = await onboarding.buildPack(fullCrmDemo(), { role: 'delivery' });
  const b = buildOnboardingBriefing(pack, { language: 'fr' });
  assert.equal(b.language, 'fr');
  assert.match(b.slides.at(-1).say, /Ébauche générée automatiquement/);
  for (const s of b.slides) assert.ok(checkSpoken(s.say, s.facts).ok, `${s.id}: ${s.say}`);
  assert.match(b.slides[0].say, /Delivery lead ou PM/);
});

test('onboarding briefing: an email or phone number in a narrative line is never said or shown', async () => {
  const pack = await onboarding.buildPack(DEMO, { role: 'ba' });
  const b = buildOnboardingBriefing(pack, { narrative: { people: 'Ask Marcus at marcus.lee@contoso.com or 613-555-0100 first.' } });
  const people = b.slides.find((s) => s.id === 'people');
  assert.equal(people.sayFrom, 'narrative');
  assert.match(people.say, /^Ask /); // how much of "Marcus at …" goes with the address is tools/people.js scrub's call
  assert.doesNotMatch(JSON.stringify(b), /contoso\.com|613-555-0100/);
});

// ------------------------------------------------------------------ final review fixes (plan 30)
test('number words, month names and quarters are claims, checked like digits', () => {
  const facts = ['14 Dec', '9', '4'];
  const probes = [
    'about twelve days late', 'Roughly two weeks behind.', 'Slipping into January.', 'Half the milestones have slipped.',
    'Go-live moves to Q3.', 'Twenty-five tasks are still open.', 'A dozen tasks are late.', 'Twice as many risks as last week.',
    'Go-live in the third quarter.', 'Environ douze jours de retard.', 'La moitié des jalons a glissé.', 'Glissement en janvier.',
    'Quatre-vingt-dix tâches ouvertes.', 'Three hundred tickets.',
  ];
  for (const line of probes) assert.equal(checkSpoken(line, facts).ok, false, line);
  assert.deepEqual(checkSpoken('about twelve days late', facts).unknown, ['twelve']);
  assert.deepEqual(checkSpoken('Slipping into January.', facts).unknown, ['January']);
  // A quarter is no longer matched to the plain number of an "And 4 more" bullet: only a date on the slide counts.
  assert.deepEqual(checkSpoken('Go-live moves to Q4.', ['14 Sep', '9', '4']).unknown, ['Q4']);
  assert.ok(checkSpoken('Go-live moves to Q4.', facts).ok, '14 Dec is in Q4');
  assert.ok(checkSpoken('Go-live is in December.', facts).ok, '14 Dec is in December');
  assert.ok(checkSpoken('Glissement en décembre.', facts).ok);
  assert.ok(checkSpoken('Nine days late, and four more on screen.', facts).ok);
  assert.ok(checkSpoken('Neuf jours de retard.', facts).ok);
  assert.ok(checkSpoken('Ninety-nine tasks.', ['99']).ok, 'a compound number word is read as one number');
  // Tone with no numbers still passes: "one", "un" and "une" are pronouns and articles; "may" is not a month.
  for (const line of ['Delivery is holding, with one concern.', 'Une seule inquiétude : la livraison tient.', 'Un point de vigilance.', 'The vendor may need a nudge.', 'Start with the ten-minute version.', 'Commencez par la version en dix minutes.', 'Often late, never lost.']) {
    assert.ok(checkSpoken(line, facts).ok, `${line}: ${checkSpoken(line, facts).unknown}`);
  }
});

test('a narrative line with a number word is rejected and the template line is said', async () => {
  const m = await demoModel();
  const rejected = buildStatusBriefing(m, { audience: 'executive', narrative: { rag: 'Roughly three weeks behind.' } });
  assert.equal(rejected.slides.find((s) => s.id === 'rag').sayFrom, 'template');
  assert.deepEqual(rejected.rejected, [{ slide: 'rag', unknown: ['three'] }]);
  // The demo's overall status slide shows a "2", so "two" is one of its facts.
  const accepted = buildStatusBriefing(m, { audience: 'executive', narrative: { rag: 'Two issues need attention.' } });
  assert.equal(accepted.slides.find((s) => s.id === 'rag').sayFrom, 'narrative');
});

test('every narrative line is stripped of email addresses, for every kind', async () => {
  const lines = { rag: 'Delivery is holding; ask dana.r2@contoso.com or dana [at] contoso [dot] com for detail.' };
  const status = buildStatusBriefing(await demoModel(), { audience: 'executive', narrative: lines });
  assert.equal(status.slides.find((s) => s.id === 'rag').sayFrom, 'narrative');
  assert.doesNotMatch(JSON.stringify(status), /contoso/);
  const decisions = buildDecisionBriefing({ raid: [], project: 'P', statusDate: '2026-10-23', narrative: { title: 'Ask x@contoso.com about these.' } });
  assert.equal(decisions.slides[0].sayFrom, 'narrative');
  assert.doesNotMatch(JSON.stringify(decisions), /contoso/);
});

test('the team\'s next two weeks leaves out milestones whose forecast is already past', async () => {
  const m = await demoModel();
  m.statusDate = '2026-10-23';
  m.milestones = [
    { name: 'Past forecast', forecast: '2026-10-20', state: 'Late', varianceDays: 3, source: { type: 'plan', ref: 'task #1' } },
    { name: 'Coming soon', forecast: '2026-10-28', state: 'Not started', varianceDays: 0, source: { type: 'plan', ref: 'task #2' } },
  ];
  const b = buildStatusBriefing(m, { audience: 'team' });
  const next = b.slides.find((s) => s.id === 'next');
  assert.deepEqual(next.bullets.map((x) => x.text), ['Coming soon: 28 Oct']);
  assert.ok(checkSpoken(next.say, next.facts).ok);
});

test('the close slide names the status report only when one is given; otherwise it points to the prompt', async () => {
  const m = await demoModel();
  for (const language of ['en', 'fr']) {
    const none = buildStatusBriefing(m, { audience: 'executive', language }).slides.at(-1);
    assert.ok(!none.bullets.some((x) => /Status report\.md/.test(x.text)), JSON.stringify(none.bullets));
    assert.match(none.text, /Weekly executive status/);
    assert.doesNotMatch(none.text, /full report has every figure|rapport complet donne chaque chiffre/);
    assert.ok(checkSpoken(none.say, none.facts).ok);
  }
  const file = 'Status reports/2026-10-23/Contoso CRM Migration - Status report.md';
  const given = buildStatusBriefing(m, { audience: 'executive', reportFile: file }).slides.at(-1);
  assert.ok(given.bullets.some((x) => x.text === `Full report: ${file}`));
  assert.match(given.text, /The full report has every figure and its source\./);
});

test('an AI tone line is marked: on its slide and in a list of its own, never in the spoken words\' label', async () => {
  const b = buildStatusBriefing(await demoModel(), { audience: 'executive', narrative: { rag: 'Delivery is holding, with one concern.' } });
  const rag = b.slides.find((s) => s.id === 'rag');
  assert.deepEqual(rag.tone, { text: 'Delivery is holding, with one concern.', say: 'Delivery is holding, with one concern.' });
  assert.deepEqual(b.aiToneLines, [{ slide: 'rag', text: 'Delivery is holding, with one concern.' }]);
  assert.doesNotMatch(rag.say + rag.text, /written by AI/);
  const plain = buildStatusBriefing(await demoModel(), { audience: 'executive' });
  assert.deepEqual(plain.aiToneLines, []);
  assert.ok(plain.slides.every((s) => s.tone === undefined));
});

test('VTT cue text is escaped; SRT is left as written', () => {
  const briefing = { slides: [{ id: 'a', text: 'R&D <go/no-go> --> next.', say: 'x', seconds: 2 }] };
  const vtt = toVtt(briefing);
  assert.match(vtt, /\nR&amp;D &lt;go\/no-go&gt; → next\.\n/);
  assert.equal((vtt.match(/-->/g) || []).length, 1, 'only the timing line has an arrow');
  assert.match(toSrt(briefing), /\nR&D <go\/no-go> --> next\.\n/);
});
