'use strict';
// A narrated, self-running PowerPoint deck from a briefing (plan 30), and the briefing folder the office tool
// build_video_briefing writes. The deck is Lumen's own PowerPoint writer (tools/pptx.js writeDeck, so a program
// template is used the same way); each slide gets its narration embedded, set to play as the slide starts, and a
// timing that moves on 0.8 s after the narration ends. The audio and timing XML is copied from a deck PowerPoint saved
// itself (test/fixtures/narrated-reference.pptx): an audio shape with "Start: Automatically" and "Hide during show".

const fs = require('node:fs');
const path = require('node:path');
const pptx = require('../pptx');
const snapshot = require('../snapshot');
const status = require('../status');
const raidTools = require('../raid');
const governance = require('../governance');
const { findDeckTemplate } = require('../change');
const { buildStatusBriefing, buildDecisionBriefing, buildOnboardingBriefing } = require('./script');
const { scrub } = require('../people');
const { citePath, outsideRoot } = require('../confine');
const { DEFAULT_SAY } = require('./say');
const voiceTools = require('./voice'); // called as voiceTools.x so tests can stand in for the speech engine
const { NAME: NARRATOR } = require('./narrator');
const { toVtt, toSrt, slideSeconds, GAP } = require('./captions');
const { hasPowerPoint } = require('./video');
const wav = require('./wav');

const SILENT_SECONDS = 6; // as voice.js: a slide without narration keeps 6 seconds
const TONE_LABEL = 'Tone line written by AI:';
const NO_FRENCH_VOICE = 'No French voice is installed in Windows, so this briefing has no narration. Add a French voice in Windows Settings > Time & language > Speech.';

const MEDIA_REL = 'http://schemas.microsoft.com/office/2007/relationships/media';
const AUDIO_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/audio';
const IMAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
// The audio shape's picture: a 1×1 transparent PNG, embedded once (PowerPoint's own speaker icon isn't needed off-slide).
const ICON_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const ICON = 609600; // the size PowerPoint gives an inserted audio shape (0.67")

/** The audio shape, left of the slide so it never shows (PowerPoint's markup, with our ids). */
const picXml = (id, rel) => `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Narration"><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr>`
  + '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>'
  + `<p:nvPr><a:audioFile r:link="${rel.audio}"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="${P14}" r:embed="${rel.media}"/></p:ext></p:extLst></p:nvPr></p:nvPicPr>`
  + `<p:blipFill><a:blip r:embed="${rel.icon}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>`
  + `<p:spPr><a:xfrm><a:off x="${-2 * ICON}" y="0"/><a:ext cx="${ICON}" cy="${ICON}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

/** The slide's timing tree as PowerPoint saves an audio shape set to start automatically: play from 0 after the slide
 *  begins, and keep the shape hidden (showWhenStopped="0"). `ms` is the length of the narration. */
const timingXml = (spid, ms) => '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
  + '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>'
  + '<p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst>'
  + '<p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
  + '<p:par><p:cTn id="5" presetID="1" presetClass="mediacall" presetSubtype="0" fill="hold" nodeType="afterEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
  + `<p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="6" dur="${ms}" fill="hold"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:cmd>`
  + '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn>'
  + '<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>'
  + '<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>'
  + `<p:audio><p:cMediaNode vol="80000" showWhenStopped="0"><p:cTn id="7" fill="hold" display="0"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:endCondLst><p:cond evt="onStopAudio" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst></p:cTn><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cMediaNode></p:audio>`
  + '</p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>';

// writeDeck reads text tokens as Markdown text (entities are un-escaped), so "&" is escaped first to keep text as written.
const tok = (s) => [{ type: 'text', text: String(s ?? '').replace(/&/g, '&amp;') }];

/** A slide's speaker notes: its spoken words, with an AI-written tone line (`tone`) on a line of its own, labelled. The
 *  label is only in the notes: never spoken, captioned or on the slide. */
function notesOf(s) {
  if (!s.say) return [];
  if (s.sayFrom !== 'narrative' || !s.tone?.say) return [s.say];
  const rest = s.say.startsWith(s.tone.say) ? s.say.slice(s.tone.say.length).trim() : s.say;
  return [`${TONE_LABEL} ${s.tone.say}`, ...(rest ? [rest] : [])];
}

/** The briefing as a pptx deck model: its first slide is the title slide, every other slide a title and bullets, and
 *  each slide's spoken words (`say`) are its speaker notes. */
function deckModel(briefing, title) {
  const [first = { bullets: [] }, ...rest] = briefing.slides || [];
  const head = first.title || briefing.project || title || 'Briefing';
  return {
    title: head, titleTokens: null,
    subtitle: (first.bullets || []).map((b) => b.text).filter((t) => t && t !== head).join(' · '),
    intro: [], introNotes: notesOf(first),
    slides: rest.map((s) => ({
      titleTokens: tok(s.title),
      content: (s.bullets || []).map((b) => ({ kind: 'p', level: 0, bullet: 'bullet', tokens: tok(b.text), fmt: {} })),
      notes: notesOf(s),
    })),
  };
}

/**
 * The briefing as a self-running .pptx (Buffer). Slides with `audio` ("audio/01.wav") get that WAV from `audioDir` (the
 * folder that holds the WAVs) embedded and played as the slide starts; every slide moves on after its `seconds`
 * (estimated from the words when missing) plus a 0.8 s pause. template: a .potx/.pptx path or Buffer, as toPptx.
 */
async function toNarratedPptx(briefing, { audioDir, template, title } = {}) {
  const slides = briefing.slides || [];
  const extend = async (zip, { slides: count }) => {
    if (count !== slides.length) throw new Error(`The deck has ${count} slides for ${slides.length} briefing slides.`);
    let types = await zip.file('[Content_Types].xml').async('string');
    const addDefault = (ext, ct) => { if (!new RegExp(`<Default Extension="${ext}"`, 'i').test(types)) types = types.replace('<Default ', `<Default Extension="${ext}" ContentType="${ct}"/><Default `); };
    const free = (stem, ext) => { let n = 1; while (zip.file(`ppt/media/${stem}${n}.${ext}`)) n++; return `${stem}${n}.${ext}`; };
    let icon = null;
    for (const [i, s] of slides.entries()) {
      const part = `ppt/slides/slide${i + 1}.xml`;
      let xml = await zip.file(part).async('string');
      const seconds = slideSeconds(s);
      let after = `<p:transition advTm="${Math.round((seconds + GAP) * 1000)}"/>`;
      if (s.audio) {
        const media = free('media', 'wav');
        zip.file(`ppt/media/${media}`, fs.readFileSync(path.join(audioDir, path.basename(s.audio))));
        if (!icon) { icon = free('image', 'png'); zip.file(`ppt/media/${icon}`, ICON_PNG); addDefault('png', 'image/png'); }
        addDefault('wav', 'audio/wav');
        const relsPart = `ppt/slides/_rels/slide${i + 1}.xml.rels`;
        const rel = { media: 'rIdLumenMedia', audio: 'rIdLumenAudio', icon: 'rIdLumenAudioIcon' };
        const rels = (await zip.file(relsPart).async('string')).replace('</Relationships>', () => `<Relationship Id="${rel.media}" Type="${MEDIA_REL}" Target="../media/${media}"/>`
          + `<Relationship Id="${rel.audio}" Type="${AUDIO_REL}" Target="../media/${media}"/><Relationship Id="${rel.icon}" Type="${IMAGE_REL}" Target="../media/${icon}"/></Relationships>`);
        zip.file(relsPart, rels);
        const id = Math.max(1, ...[...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => +m[1])) + 1;
        xml = xml.replace('</p:spTree>', () => `${picXml(id, rel)}</p:spTree>`);
        after += timingXml(id, Math.round(seconds * 1000));
      }
      zip.file(part, xml.replace('</p:clrMapOvr>', () => `</p:clrMapOvr>${after}`));
    }
    zip.file('[Content_Types].xml', types);
  };
  const out = await pptx.writeDeck(deckModel(briefing, title), { title, template, onePage: true, extend });
  return out.buffer;
}

const safeName = (s) => String(s ?? '').replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').trim() || 'Project';
// A role's name in a folder name, as onboarding.packPath writes it: "Delivery lead / PM" → "Delivery lead PM".
const roleLabel = (s) => String(s ?? '').replace(/[<>:"/\\|?*\u0000-\u001F]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Newcomer';
const friendly = (msg) => Object.assign(new Error(msg), { friendly: true });

/**
 * The ten-minute version to narrate: a Pack object, or the path of a saved pack.json (onboarding.packPath). A saved file
 * may have been edited by hand, so every text in it is stripped of contact details again (D2). Returns { pack, file },
 * `file` being what the close slide names: the pack's Markdown copy beside it when there is one, notebook-relative.
 */
function loadPack(pack, root) {
  let file = null;
  if (typeof pack === 'string') {
    const abs = path.resolve(root, pack);
    try { pack = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { throw friendly(`Can't read the ten-minute version "${path.basename(abs)}".`); }
    const md = abs.replace(/\.json$/i, '.md');
    file = citePath(root, md !== abs && fs.existsSync(md) ? md : abs);
  }
  if (!pack || pack.schemaVersion !== 1 || !Array.isArray(pack.sections)) throw friendly("That file isn't a ten-minute version Lumen made.");
  const text = (s) => (typeof s === 'string' ? scrub(s) : s);
  return {
    file,
    pack: {
      ...pack, project: text(pack.project), roleName: text(pack.roleName),
      sections: pack.sections.map((s) => ({
        ...s, title: text(s.title),
        facts: (Array.isArray(s.facts) ? s.facts : []).map((f) => ({ ...f, text: text(f?.text) })),
        ...(s.summary ? { summary: { ...s.summary, text: text(s.summary.text) } } : {}),
      })),
    },
  };
}

/**
 * build_video_briefing: the briefing script from the status model (or the decisions, or the ten-minute version), narration
 * with the Lumen narrator or Windows speech, then "Briefings/<status date> - <Executive|Team|Decisions>/" (the ten-minute version:
 * "Briefings/<date made> - Onboarding <Role>/") with briefing.json, audio/NN.wav, the narrated deck and captions (.vtt,
 * .srt). kind 'onboarding' needs `pack` (a Pack or the path of a saved pack.json) and `root`, and no plan.
 * settings: settings.briefing ({ voice, say }), which older installs don't have.
 */
async function buildVideoBriefing(planFile, { raid, backlog, root, kind = 'status', audience = 'executive', since, voice, language = 'en', narrative, adrs, statusDate, settings, pack } = {}) {
  const conf = { voice: null, say: {}, ...(settings && typeof settings === 'object' ? settings : {}) };
  const say = { ...DEFAULT_SAY, ...(conf.say && typeof conf.say === 'object' ? conf.say : {}) };
  root = root || (planFile ? path.dirname(planFile) : null);
  if (!root) throw new Error('buildVideoBriefing needs the notebook folder (root) or a plan.');
  const onboarding = kind === 'onboarding' ? loadPack(pack, root) : null; // read first: a bad file stops before any work
  const m = onboarding ? null : await status.buildModel(planFile, { raid, backlog, root, statusDate });
  // An explicit voice wins, except the Lumen narrator for French (it only speaks English). French briefings use the
  // Settings voice only when it is a French one.
  let useVoice = language === 'fr' && voice === NARRATOR ? null : voice || null;
  let noVoice = NO_FRENCH_VOICE;
  if (!useVoice && language !== 'fr') useVoice = conf.voice || null;
  if (!useVoice && language === 'fr') {
    const voices = await voiceTools.listVoices();
    if (!voices.length) noVoice = voiceTools.NO_SPEECH; // no voice at all: Windows speech is blocked or missing
    const isFr = (v) => /^fr/i.test(v.culture || '');
    useVoice = (conf.voice && voices.find((v) => v.name === conf.voice && isFr(v))?.name) || voices.find(isFr)?.name || null;
  }
  const common = { audience, language, narrative: narrative && typeof narrative === 'object' ? narrative : {}, say, voice: useVoice };
  let briefing;
  if (onboarding) {
    briefing = buildOnboardingBriefing(onboarding.pack, { ...common, packFile: onboarding.file });
  } else if (kind === 'decisions') {
    const items = raid ? await status.readRaid((await raidTools.latestRaid(raid)).used) : [];
    briefing = buildDecisionBriefing({ ...common, raid: items, adrs: adrs ? governance.readAdrs(adrs, { root }) : null, since, project: m.project, statusDate: m.statusDate, sources: m.provenance?.sources || [] });
  } else {
    // The close slide names the status report only when build_status_report has saved it for this status date.
    const report = path.join(root, 'Status reports', String(m.statusDate), `${String(m.project).replace(/[<>:"/\\|?*]/g, '_')} - Status report.md`);
    briefing = buildStatusBriefing(m, { ...common, reportFile: fs.existsSync(report) ? citePath(root, report) : null });
  }

  const label = onboarding ? `Onboarding ${roleLabel(briefing.roleName || briefing.role)}` : kind === 'decisions' ? 'Decisions' : briefing.audience === 'team' ? 'Team' : 'Executive';
  const folder = path.join(root, 'Briefings', `${briefing.statusDate} - ${label}`);
  const base = `${safeName(briefing.project)} - ${label} briefing`;
  const audioDir = path.join(folder, 'audio');
  const jobs = briefing.slides.map((s, i) => ({ text: s.say, out: path.join(audioDir, `${String(i + 1).padStart(2, '0')}.wav`) }));
  const files = { json: path.join(folder, 'briefing.json'), pptx: path.join(folder, `${base}.pptx`), vtt: path.join(folder, `${base}.vtt`), srt: path.join(folder, `${base}.srt`) };
  // A Briefings folder (or a folder or file in it) that is a link leading outside the notebook: nothing is written.
  if ([audioDir, ...jobs.map((j) => j.out), ...Object.values(files)].some((f) => outsideRoot(root, f))) {
    throw friendly("The Briefings folder here links to a place outside this notebook, so the briefing wasn't saved.");
  }
  fs.mkdirSync(audioDir, { recursive: true });
  for (const j of jobs) snapshot.beforeWrite(j.out);
  // French with no French voice (or no voice at all): an English voice would read French badly, so there is no narration.
  const speech = language === 'fr' && !useVoice
    ? { files: jobs.map((j) => { fs.writeFileSync(j.out, wav.silence(SILENT_SECONDS)); return { out: j.out, seconds: SILENT_SECONDS }; }), warning: noVoice }
    : await voiceTools.synthesise(jobs, { voice: useVoice, fallback: 'silence' });
  briefing.slides.forEach((s, i) => { s.seconds = speech.files[i].seconds; s.audio = `audio/${path.basename(jobs[i].out)}`; });
  if (!speech.warning && speech.voice) briefing.voice = speech.voice; // the voice that read it (Automatic picks one)

  // Without speech the WAVs are silence: the deck then has no narration, only the timings.
  const forDeck = speech.warning ? { ...briefing, slides: briefing.slides.map(({ audio, ...s }) => s) } : briefing;
  const deck = await toNarratedPptx(forDeck, { audioDir, title: base, template: findDeckTemplate(root) || undefined });
  const writeFile = (file, data) => { snapshot.beforeWrite(file); fs.writeFileSync(file, data); };
  // Readers (the player, the file card) treat a missing 'narration' as true: older briefing.json files lack it.
  writeFile(files.json, JSON.stringify({ ...briefing, narration: !speech.warning, ...(speech.warning ? { warning: speech.warning } : {}) }, null, 2));
  writeFile(files.pptx, deck);
  writeFile(files.vtt, toVtt(briefing));
  writeFile(files.srt, toSrt(briefing));

  const seconds = Math.round(briefing.slides.reduce((t, s) => t + s.seconds + GAP, 0) * 10) / 10;
  return {
    saved: files.pptx, folder, seconds, slides: briefing.slides.length,
    narrativeRejected: briefing.rejected, dropped: briefing.dropped,
    video: hasPowerPoint() ? 'available' : 'needs PowerPoint',
    ...(speech.warning ? { warning: speech.warning } : {}),
  };
}

module.exports = { toNarratedPptx, buildVideoBriefing, deckModel };
