const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const JSZip = require('jszip');
const { XMLValidator } = require('fast-xml-parser');
const wav = require('../tools/briefing/wav');
const { toNarratedPptx } = require('../tools/briefing/deck');

const ROOT = path.join(__dirname, '..');
const REFERENCE = path.join(__dirname, 'fixtures', 'narrated-reference.pptx'); // saved by PowerPoint: 2 slides, audio that plays on entry, timings
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-briefing-deck-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));

const audioDir = path.join(temp, 'audio');
fs.mkdirSync(audioDir, { recursive: true });
fs.writeFileSync(path.join(audioDir, '01.wav'), wav.silence(3));
fs.writeFileSync(path.join(audioDir, '02.wav'), wav.silence(5));

const BRIEFING = {
  schemaVersion: 1, kind: 'status', audience: 'executive', language: 'en', project: 'Contoso CRM Migration', statusDate: '2026-10-30',
  slides: [
    { id: 'title', title: 'Contoso CRM Migration', layout: 'title', bullets: [{ text: 'Contoso CRM Migration' }, { text: 'Status at 30 Oct 2026' }, { text: 'Overall: Amber' }],
      say: 'Contoso CRM Migration: status briefing for 30 October 2026. Overall, the project is Amber.', text: 'Contoso CRM Migration: status briefing for 30 Oct 2026. Overall, the project is Amber.', seconds: 3, audio: 'audio/01.wav' },
    { id: 'risks', title: 'Top risks and issues', layout: 'bullets', bullets: [{ text: 'R-02 Owner\'s "go/no-go" $5k & <data> (Dana, score 9)' }],
      say: 'Top risks and issues: Owner\'s "go/no-go" $5k, owned by Dana.', text: 'Top risks and issues: Owner\'s "go/no-go" $5k, owned by Dana.', seconds: 5, audio: 'audio/02.wav' },
  ],
};

let zipPromise;
const deck = () => (zipPromise ||= toNarratedPptx(BRIEFING, { audioDir, title: 'Contoso CRM Migration - Executive briefing' }).then((b) => JSZip.loadAsync(b)));
const read = async (zip, name) => { const f = zip.file(name); assert.ok(f, `${name} is in the package`); return f.async('string'); };
const timingNames = (xml) => [...(/<p:timing>[\s\S]*<\/p:timing>/.exec(xml) || [''])[0].matchAll(/<([a-z0-9]+:[A-Za-z0-9]+)[\s/>]/g)].map((m) => m[1]);

test('embeds audio', async () => {
  const zip = await deck();
  assert.ok(zip.file('ppt/media/media1.wav'));
  assert.ok(zip.file('ppt/media/media2.wav'));
  assert.equal(wav.duration(await zip.file('ppt/media/media2.wav').async('nodebuffer')), 5);
  assert.match(await read(zip, '[Content_Types].xml'), /<Default Extension="wav" ContentType="audio\/wav"\/>/);
  for (const name of Object.keys(zip.files).filter((n) => n.endsWith('.xml') || n.endsWith('.rels'))) {
    assert.equal(XMLValidator.validate(await zip.file(name).async('string')), true, `${name} is well-formed`);
  }
});

test('relationships', async () => {
  const rels = await read(await deck(), 'ppt/slides/_rels/slide1.xml.rels');
  assert.match(rels, /Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/audio" Target="\.\.\/media\/media1\.wav"/);
  assert.match(rels, /Type="http:\/\/schemas\.microsoft\.com\/office\/2007\/relationships\/media" Target="\.\.\/media\/media1\.wav"/);
  assert.match(rels, /relationships\/image" Target="\.\.\/media\/[^"]+\.png"/);
});

test('auto-advance', async () => {
  const zip = await deck();
  assert.match(await read(zip, 'ppt/slides/slide1.xml'), /advTm="3800"/);
  assert.match(await read(zip, 'ppt/slides/slide2.xml'), /advTm="5800"/);
});

test('plays on entry', async () => {
  const zip = await deck();
  const ref = await read(await JSZip.loadAsync(fs.readFileSync(REFERENCE)), 'ppt/slides/slide1.xml');
  for (const n of [1, 2]) {
    const xml = await read(zip, `ppt/slides/slide${n}.xml`);
    const timing = /<p:timing>[\s\S]*<\/p:timing>/.exec(xml)?.[0] || '';
    assert.match(timing, /<p:audio>/);
    assert.match(timing, /cmd="playFrom\(0\.0\)"/);
    assert.deepEqual(timingNames(xml), timingNames(ref), `slide ${n} has the same timing tree as PowerPoint's`);
    // The audio shape is off the slide, and the timing targets it.
    const pic = /<p:pic>[\s\S]*?<\/p:pic>/.exec(xml)[0];
    const id = /<p:cNvPr id="(\d+)"/.exec(pic)[1];
    assert.match(timing, new RegExp(`<p:spTgt spid="${id}"/>`));
    assert.match(pic, /<a:off x="-\d+"/);
  }
});

test('notes hold the narration', async () => {
  const notes = await read(await deck(), 'ppt/notesSlides/notesSlide1.xml');
  assert.ok(notes.includes(BRIEFING.slides[0].say));
  const notes2 = await read(await deck(), 'ppt/notesSlides/notesSlide2.xml');
  assert.ok(notes2.includes('Owner&apos;s &quot;go/no-go&quot; $5k'));
  const slide2 = await read(await deck(), 'ppt/slides/slide2.xml');
  assert.ok(slide2.includes('R-02 Owner&apos;s &quot;go/no-go&quot; $5k &amp; &lt;data&gt;'), 'bullet text kept as written');
});

test('a slide without audio still advances on its own', async () => {
  const silent = { ...BRIEFING, slides: BRIEFING.slides.map(({ audio, seconds, ...s }) => s) };
  const zip = await JSZip.loadAsync(await toNarratedPptx(silent, { audioDir }));
  assert.equal(zip.file('ppt/media/media1.wav'), null);
  const xml = await read(zip, 'ppt/slides/slide1.xml');
  assert.match(xml, /advTm="\d+"/);
  assert.doesNotMatch(xml, /<p:timing>/);
});

function callTool(root, name, args) {
  const input = [{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }].map((x) => JSON.stringify(x)).join('\n') + '\n';
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'tools', 'office-mcp.js')], {
      env: { ...process.env, OFFICE_MCP_ROOT: root, OFFICE_MCP_READONLY: '0', LUMEN_DATA: path.join(temp, 'data'), LUMEN_SNAPSHOT_DIR: '' },
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; if (out.includes('\n')) child.stdin.end(); });
    child.on('error', reject);
    child.on('close', () => { try { resolve(JSON.parse(out.trim().split('\n')[0]).result); } catch (e) { reject(new Error(`${e.message}: ${out}`)); } });
    child.stdin.write(input);
  });
}

test('tool over stdio', { timeout: 240000 }, async () => {
  const root = path.join(temp, 'demo');
  fs.cpSync(path.join(ROOT, 'demo'), root, { recursive: true });
  const r = await callTool(root, 'build_video_briefing', { plan: 'Contoso CRM Migration.xml', raid: 'CRM Migration - RAID Log.xlsx', audience: 'executive' });
  assert.ok(!r.isError, r.content[0].text);
  const out = JSON.parse(r.content[0].text);
  assert.match(out.saved, /briefing\.pptx$/);
  const folder = path.dirname(out.saved);
  assert.equal(path.basename(path.dirname(folder)), 'Briefings');
  assert.ok(fs.existsSync(path.join(folder, 'briefing.json')));
  const b = JSON.parse(fs.readFileSync(path.join(folder, 'briefing.json'), 'utf8'));
  const wavs = fs.readdirSync(path.join(folder, 'audio')).filter((f) => f.endsWith('.wav'));
  assert.equal(wavs.length, b.slides.length);
  assert.equal(out.slides, b.slides.length);
  assert.ok(b.slides.every((s, i) => s.audio === `audio/${String(i + 1).padStart(2, '0')}.wav` && s.seconds > 0));
  assert.ok(fs.readdirSync(folder).some((f) => f.endsWith('.vtt')));
  assert.ok(fs.readdirSync(folder).some((f) => f.endsWith('.srt')));
  assert.ok(Array.isArray(out.narrativeRejected) && Array.isArray(out.dropped));
  assert.ok(['available', 'needs PowerPoint'].includes(out.video));
  assert.ok(out.seconds > 0);
  if (process.platform !== 'win32') assert.ok(out.warning);
});

// buildVideoBriefing with the speech engine stood in for: no PowerShell, so these run anywhere.
function withVoice(stub, fn) {
  const voiceTools = require('../tools/briefing/voice');
  const real = { listVoices: voiceTools.listVoices, synthesise: voiceTools.synthesise };
  Object.assign(voiceTools, stub);
  return Promise.resolve().then(fn).finally(() => Object.assign(voiceTools, real));
}
const fakeSynth = (seen, warning) => async (jobs, opts) => {
  seen.push(opts);
  jobs.forEach((j) => { fs.mkdirSync(path.dirname(j.out), { recursive: true }); fs.writeFileSync(j.out, wav.silence(3)); });
  return { files: jobs.map((j) => ({ out: j.out, seconds: 3 })), ...(warning ? { warning } : {}) };
};
function demoCopy(name) {
  const root = path.join(temp, name);
  fs.cpSync(path.join(ROOT, 'demo'), root, { recursive: true });
  return root;
}
const run = (root, extra) => require('../tools/briefing/deck').buildVideoBriefing(path.join(root, 'Contoso CRM Migration.xml'), { raid: path.join(root, 'CRM Migration - RAID Log.xlsx'), root, ...extra });
const briefingJson = (out) => JSON.parse(fs.readFileSync(path.join(out.folder, 'briefing.json'), 'utf8'));

test('briefing.json records whether there is narration', { timeout: 120000 }, async () => {
  const seen = [];
  const spoken = await withVoice({ synthesise: fakeSynth(seen) }, () => run(demoCopy('narr-yes'), {}));
  const yes = briefingJson(spoken);
  assert.equal(yes.narration, true);
  assert.equal(yes.warning, undefined);

  const msg = "Windows speech isn't available on this computer, so the briefing was saved as a deck without narration.";
  const silent = await withVoice({ synthesise: fakeSynth(seen, msg) }, () => run(demoCopy('narr-no'), {}));
  const no = briefingJson(silent);
  assert.equal(no.narration, false);
  assert.equal(no.warning, msg);
  assert.equal(silent.warning, msg);
});

test('a French briefing uses the Settings voice only when it is French', { timeout: 240000 }, async () => {
  const voices = [{ name: 'Microsoft Mark', culture: 'en-US' }, { name: 'Microsoft Julie', culture: 'fr-FR' }, { name: 'Microsoft Paul', culture: 'fr-FR' }];
  const voiceUsed = async (name, extra) => {
    const seen = [];
    await withVoice({ listVoices: async () => voices, synthesise: fakeSynth(seen) }, () => run(demoCopy(name), extra));
    return seen[0].voice;
  };
  assert.equal(await voiceUsed('fr-en', { language: 'fr', settings: { voice: 'Microsoft Mark' } }), 'Microsoft Julie'); // English Settings voice is skipped
  assert.equal(await voiceUsed('fr-fr', { language: 'fr', settings: { voice: 'Microsoft Paul' } }), 'Microsoft Paul'); // a French one wins
  assert.equal(await voiceUsed('fr-explicit', { language: 'fr', voice: 'Microsoft Mark', settings: { voice: 'Microsoft Paul' } }), 'Microsoft Mark'); // explicit input always wins
  assert.equal(await voiceUsed('en-conf', { settings: { voice: 'Microsoft Paul' } }), 'Microsoft Paul'); // English keeps the Settings voice
  // The Lumen narrator only speaks English: asked for by name, or saved in Settings, a French briefing still gets a French voice.
  assert.equal(await voiceUsed('fr-narrator', { language: 'fr', voice: 'Lumen narrator', settings: { voice: 'Microsoft Paul' } }), 'Microsoft Paul');
  assert.equal(await voiceUsed('fr-narrator-conf', { language: 'fr', settings: { voice: 'Lumen narrator' } }), 'Microsoft Julie');
  assert.equal(await voiceUsed('en-narrator', { voice: 'Lumen narrator' }), 'Lumen narrator');
});

test('a French briefing with no French voice has no narration and never uses an English voice', { timeout: 120000 }, async () => {
  const seen = [];
  const out = await withVoice({ listVoices: async () => [{ name: 'Microsoft Mark', culture: 'en-US' }], synthesise: fakeSynth(seen) }, () => run(demoCopy('fr-none'), { language: 'fr', settings: { voice: 'Microsoft Mark' } }));
  const b = briefingJson(out);
  assert.equal(b.narration, false);
  assert.match(b.warning, /No French voice is installed/);
  assert.equal(out.warning, b.warning);
  assert.deepEqual(seen, []); // the speech engine is never asked, so no English voice reads French
  assert.ok(b.slides.every((s) => s.seconds === 6));
});

// ------------------------------------------------------------------ the ten-minute version as a video (plan 31, task 7)
const onboarding = require('../tools/onboarding');
async function savedPack(root, role) {
  const pack = await onboarding.buildPack(root, { role });
  const rel = onboarding.packPath(pack.roleName);
  fs.mkdirSync(path.join(root, 'Onboarding'), { recursive: true });
  fs.writeFileSync(path.join(root, rel.json), JSON.stringify(pack, null, 2));
  fs.writeFileSync(path.join(root, rel.md), onboarding.renderPackMarkdown(pack));
  return { pack, rel };
}

test('onboarding video: the saved ten-minute version becomes a narrated briefing in its own folder', { timeout: 120000 }, async () => {
  const root = demoCopy('ob-video');
  const { pack, rel } = await savedPack(root, 'ba');
  const seen = [];
  const out = await withVoice({ synthesise: fakeSynth(seen) }, () => require('../tools/briefing/deck').buildVideoBriefing(null, { kind: 'onboarding', pack: path.join(root, rel.json), root }));
  assert.equal(out.folder, path.join(root, 'Briefings', `${pack.builtAt.slice(0, 10)} - Onboarding Business analyst`));
  assert.equal(path.basename(out.saved), 'Contoso CRM Migration - Onboarding Business analyst briefing.pptx');
  const b = briefingJson(out);
  assert.equal(b.kind, 'onboarding');
  assert.equal(b.narration, true);
  assert.deepEqual(b.slides.map((s) => s.id), ['title', 'dates', 'decisions', 'people', 'path', 'close']);
  assert.deepEqual(out.dropped.map((d) => d.slide), ['purpose', 'how-we-work']);
  assert.equal(out.slides, b.slides.length);
  assert.equal(fs.readdirSync(path.join(out.folder, 'audio')).filter((f) => f.endsWith('.wav')).length, b.slides.length);
  assert.ok(fs.existsSync(out.saved.replace(/\.pptx$/, '.vtt')) && fs.existsSync(out.saved.replace(/\.pptx$/, '.srt')));
  assert.deepEqual(b.sources[0], { kind: 'Ten-minute version', file: 'Onboarding/Business analyst - pack.md' });
  assert.ok(b.slides.at(-1).bullets.some((x) => x.text === 'Full version: Onboarding/Business analyst - pack.md'));
});

test('onboarding video: a role with a slash gets a clean folder name, and contact details in a saved pack are never said', { timeout: 120000 }, async () => {
  const root = demoCopy('ob-clean');
  const { rel } = await savedPack(root, 'delivery');
  const file = path.join(root, rel.json);
  const pack = JSON.parse(fs.readFileSync(file, 'utf8'));
  const people = pack.sections.find((s) => s.id === 'people');
  people.facts[0].text = `${people.facts[0].text} <tom.becker@contoso.com>, 613-555-0100`;
  fs.writeFileSync(file, JSON.stringify(pack));
  const out = await withVoice({ synthesise: fakeSynth([]) }, () => require('../tools/briefing/deck').buildVideoBriefing(null, { kind: 'onboarding', pack: file, root }));
  assert.match(path.basename(out.folder), / - Onboarding Delivery lead PM$/);
  const text = fs.readFileSync(path.join(out.folder, 'briefing.json'), 'utf8');
  assert.doesNotMatch(text, /contoso\.com|613-555-0100/);
  assert.doesNotMatch(fs.readFileSync(out.saved.replace(/\.pptx$/, '.vtt'), 'utf8'), /contoso\.com|613-555-0100/);
});

test('onboarding video over stdio: by role it uses the saved ten-minute version, and says when there is none', { timeout: 240000 }, async () => {
  const root = demoCopy('ob-tool');
  const none = await callTool(root, 'build_video_briefing', { kind: 'onboarding', role: 'ba' });
  assert.ok(none.isError);
  assert.match(none.content[0].text, /no ten-minute version for Business analyst/);
  const outside = await callTool(root, 'build_video_briefing', { kind: 'onboarding', pack: path.join(ROOT, 'package.json') });
  assert.ok(outside.isError);
  assert.match(outside.content[0].text, /outside/);
  const noPlan = await callTool(root, 'build_video_briefing', { kind: 'status' });
  assert.ok(noPlan.isError);

  await savedPack(root, 'ba');
  const r = await callTool(root, 'build_video_briefing', { kind: 'onboarding', role: 'Business analyst' });
  assert.ok(!r.isError, r.content[0].text);
  const out = JSON.parse(r.content[0].text);
  assert.match(out.saved, /Onboarding Business analyst briefing\.pptx$/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(out.saved), 'briefing.json'), 'utf8')).kind, 'onboarding');
});

test('onboarding video: an email in a narrative line reaches neither briefing.json nor the captions', { timeout: 120000 }, async () => {
  const root = demoCopy('ob-narrative');
  const { rel } = await savedPack(root, 'ba');
  const out = await withVoice({ synthesise: fakeSynth([]) }, () => require('../tools/briefing/deck').buildVideoBriefing(null, { kind: 'onboarding', pack: path.join(root, rel.json), root, narrative: { people: 'Ask Marcus at marcus.lee@contoso.com first.' } }));
  const b = briefingJson(out);
  assert.equal(b.slides.find((s) => s.id === 'people').sayFrom, 'narrative');
  assert.doesNotMatch(fs.readFileSync(path.join(out.folder, 'briefing.json'), 'utf8'), /contoso\.com/);
  assert.doesNotMatch(fs.readFileSync(out.saved.replace(/\.pptx$/, '.vtt'), 'utf8'), /contoso\.com/);
});

// ------------------------------------------------------------------ final review fixes (plan 30)
test('an AI tone line is labelled in the speaker notes, and the label is never spoken or captioned', async () => {
  const toned = {
    ...BRIEFING,
    slides: BRIEFING.slides.map((s, i) => (i === 1 ? { ...s, say: `Holding steady. ${s.say}`, text: `Holding steady. ${s.text}`, sayFrom: 'narrative', tone: { text: 'Holding steady.', say: 'Holding steady.' } } : s)),
  };
  const zip = await JSZip.loadAsync(await toNarratedPptx(toned, { audioDir }));
  const notes = await read(zip, 'ppt/notesSlides/notesSlide2.xml');
  assert.ok(notes.includes('Tone line written by AI: Holding steady.'), notes);
  assert.ok(notes.includes('Top risks and issues: Owner&apos;s'), 'the template line follows');
  assert.doesNotMatch(require('../tools/briefing/captions').toVtt(toned), /written by AI/);
});

test('the close slide names the status report only when it is in the notebook', { timeout: 120000 }, async () => {
  const closeOf = (out) => briefingJson(out).slides.at(-1);
  const none = closeOf(await withVoice({ synthesise: fakeSynth([]) }, () => run(demoCopy('close-none'), {})));
  assert.ok(!none.bullets.some((x) => /Status report/.test(x.text)), JSON.stringify(none.bullets));
  assert.match(none.text, /Weekly executive status/);

  const root = demoCopy('close-report');
  const first = await withVoice({ synthesise: fakeSynth([]) }, () => run(root, {}));
  const date = briefingJson(first).statusDate;
  const rel = `Status reports/${date}/Contoso CRM Migration - Status report.md`;
  fs.mkdirSync(path.join(root, 'Status reports', date), { recursive: true });
  fs.writeFileSync(path.join(root, rel), '# Status');
  const close = closeOf(await withVoice({ synthesise: fakeSynth([]) }, () => run(root, {})));
  assert.ok(close.bullets.some((x) => x.text === `Full report: ${rel}`), JSON.stringify(close.bullets));
  assert.match(close.text, /The full report has every figure/);
});

test('briefing.json lists the AI tone lines', { timeout: 120000 }, async () => {
  const out = await withVoice({ synthesise: fakeSynth([]) }, () => run(demoCopy('tone-json'), { narrative: { rag: 'Delivery is holding, with one concern.' } }));
  assert.deepEqual(briefingJson(out).aiToneLines, [{ slide: 'rag', text: 'Delivery is holding, with one concern.' }]);
});

test('a French briefing when Windows speech is blocked says speech isn\'t available, not that French is missing', { timeout: 120000 }, async () => {
  const seen = [];
  const out = await withVoice({ listVoices: async () => [], synthesise: fakeSynth(seen) }, () => run(demoCopy('fr-blocked'), { language: 'fr' }));
  const b = briefingJson(out);
  assert.equal(b.narration, false);
  assert.match(b.warning, /speech isn't available on this computer/);
  assert.doesNotMatch(b.warning, /French/);
  assert.deepEqual(seen, []);
});

test('a Briefings folder that is a link leading outside the notebook is refused, and nothing is written there', { timeout: 120000 }, async () => {
  const root = demoCopy('linked-out');
  const elsewhere = path.join(temp, 'elsewhere');
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.symlinkSync(elsewhere, path.join(root, 'Briefings'), 'junction');
  await assert.rejects(withVoice({ synthesise: fakeSynth([]) }, () => run(root, {})), (e) => e.friendly && /outside/.test(e.message));
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});
