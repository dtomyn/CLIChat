# 100 — Get useful in days: a reading path, the ten-minute version, terms, who to ask and quizzes

## Intent
As someone joining a program, I want Lumen to give me a reading path for my role through the program's own documents, a
ten-minute version of the program, its terms and acronyms, short quizzes to check I have understood, and who to ask
about what, so that I am useful in days instead of weeks and stop interrupting people with questions the documents
already answer.

## Where
- **New here?** page (`#/onboarding`), with the tabs **Reading path**, **Ten-minute version**, **Terms** and **Who to ask**,
  and a **Your role** picker in the header. There is no left-rail item: the page opens from Home (below).
- **Home**:
  - a permanent **New here?** link in the section links (beside **View workflows**), always shown, that opens the page;
  - the card **New to this program? Start here** (button **Start here**, and a small **Hide** button). It shows when the
    notebook folder has a `Knowledge` folder at its top level, or a Knowledge Inventory workbook anywhere in it, and it
    has not been hidden for that folder. **Hide** hides it for the current folder only.
- On the page, when the card is hidden for the current folder: the line "The “Start here” card is hidden on Home for this
  folder." with **Show on Home**.
- Agent **Program guide** 🧭 (category *Everyday*, edit access) with the skills **Program knowledge layer**
  ([32](32-program-knowledge.md)), **Program onboarding** (`onboarding`) and **Program map** ([97](97-program-map.md)).
  Starters: "I'm new as a tester. Where do I start?", "What does HIP mean here?" and "Who should I ask about the fee
  rules?".
- In chat, five tools of the **Program onboarding** skill: `who_to_ask`, `program_terms`, `onboarding_path` (read) and
  `build_onboarding_pack`, `save_quiz` (write), shown as "Finding who knows about <topic>", "Looking up <term> in the
  program's terms" (or "Reading the program's terms"), "Building a reading path for <role>", "Writing the ten-minute
  version for <role>" and "Checking and saving a quiz on <file>". The skill also gives `build_video_briefing` for the
  video of the ten-minute version ([99](99-video-briefings.md)).

## Inputs & controls
**Your role** (header): Business analyst, Delivery lead / PM, Developer, Tester, Change and training, Security or
Executive sponsor. The choice is saved for you and this folder.

**Reading path tab.** The steps in order, each with its number, title, why, minutes and the document found (or "Not in
this notebook yet. Lumen looked for file names with: …", in plain words). A bar shows the minutes read out of the total.
Per step:
- **Done** (a checkbox; disabled while there is no document, unless already ticked).
- **Open**: opens the document.
- **Ask about this**: opens a new chat with the Program guide, the document attached and a question ready to send or
  change.
- **Quiz me**, when a quiz exists for the document, with "Last quiz: 4 of 5" once taken; otherwise **Make a quiz**, which
  starts a chat with the Program guide that writes 5 questions with a quoted sentence each and saves them. Folder steps
  (the decisions folder) have neither.
- A step ticked Done whose document has changed since shows **Updated since you read it**.

**A quiz** is taken inline, one question at a time: four choices, then **Right.**, or **Not quite. The document says:**
with the sentence, where it is (file, heading, line) and **Open at this place**; then **Next question** and, after the
last, **See your score** ("You got 4 of 5 right.") and **Take it again**.

**Ten-minute version tab.** The saved version for the chosen role, in sections, each fact followed by where it was found
(file, cell or heading, line). **Make it** (or **Make it again**) starts a chat with the Program guide that writes it.
**Open** opens the Markdown file. **Make a video** appears only when the version exists and starts a chat that makes the
narrated video ([99](99-video-briefings.md)).

**Terms tab.** A search box (**Look up**). With nothing typed, the first 100 terms. Terms with more than one meaning are
listed first under **Terms with more than one meaning here**, each meaning with its source.

**Who to ask tab.** A search box (**Find**) taking a topic or an ID (for example `fee rules` or `FD-012`), and the line
"Names come from the program's own files. Lumen doesn't contact anyone."

**In chat.**
- `who_to_ask { query }`; `program_terms { query? }`; `onboarding_path { role }`.
- `build_onboarding_pack { role, plan?, raid?, narrative? }`: `narrative` is one short paragraph per section id (`purpose`,
  `dates`, `how-we-work`, `architecture`, `decisions`, `risks`, `people`, `terms`, `path`).
- `save_quiz { path, questions: [{ q, choices (4), answer (0–3), quote }] }`.

## Behaviour (as implemented)
**Who to ask** (`tools/people.js`). Names and roles are read from the program's own files only, each with where it was
found and how:
- an `Owner:`, `Author:` or `Approver:` line in the first 15 lines of a Markdown or Word file (`owner-line`);
- a "Approved by NAME" stamp (`approved`) and the *Approver* column of `Published/publishing-log.xlsx` (`published`);
- a RAID log's owners (`raid-owner`), a plan's task resources (`plan-resource`), a capacity sheet's people and roles
  (`capacity`), a control matrix's responsible column (`control`) and a backlog's *Assigned To* (`backlog`).

Proposed copies, `(proposed)`, are skipped, and so are **Lumen's own outputs**: the `Onboarding/` and `Briefings/` folders
at the top of the notebook are never read as program documents (by who to ask, terms or reading paths), so a saved
ten-minute version never becomes a source of the next one.

A value that is a role rather than a person ("Licensing Business Owner") is kept as a role: the capacity sheet's roles and
a change roles workbook decide, and so do role words such as lead, manager, owner, architect, analyst, sponsor, officer,
director, tester, developer, engineer, designer, coordinator, consultant, administrator and specialist, role
abbreviations (BA, PM, QA, SMEs) and C-level titles (CIO, CTO, CISO), and a value starting "Head of".
- **Groups are never people**: a value ending in committee, board, group, office, desk, team, PMO, SMEs, vendor, supplier,
  council, forum, panel, unit, department or squad ("Steering Committee", "Service Desk") is a role.
- **Placeholders are nobody**: TBD, TBC, TBA, N/A, unassigned, none, unknown, vacant and "to be confirmed" give neither a
  person nor a role.
- "Dana Smith, Delivery Lead", "Dana Smith - Lead BA" and "Lee Wong (Tester)" are a person with that role.
- **Two names separated by a comma are two people** ("Dana Smith, Jo Brown"), in owner lines and RAID owner cells alike.
  Only when one side is a single word and there are no digits is it a name written surname first: `Smith, Dana` becomes
  `Dana Smith`.
- After a comma, a part with a digit, " at " or a contact word (tel., phone, mobile, email, fax) is dropped, so
  "Kim Park, tel. 613.555.0100" is Kim Park.
- `(fictional)` and brackets are removed.

The same name written differently in capitals is one person; **initials ("D. Smith") are not merged** with the full name
and are listed apart.

A question gets up to 5 people. A query word found in an area's topic or in one of the person's roles scores a point,
doubled for owner lines and approval stamps. A role that matches is given as a reason, "named with this role", with the
file and place where the person was named with it; **every person returned has at least one reason with its source**.
The same reason (topic, how and file) is given once. When the query holds an ID and the program map ([97](97-program-map.md)) has been
built, the owners of items that define or cite that ID are added, labelled "owns an item that refers to it". Owners given
only as a role come back separately as `roles` ("The Licensing Business Owner, named only by role"), with no name
invented. Each answer lists its reasons, each with the file and place; nothing is returned when nothing matches ("No one is
named for that in the program's own files."). Lumen contacts no one.

**No contact details.** Email addresses (including written out, "dana at contoso dot com" and "dana at contoso.com") and
phone numbers (including UK mobiles such as 07700 900123 and French numbers in pairs such as 06 12 34 56 78) are taken out
of every name, role, topic, heading, term, fact, quiz text and summary before it is stored, returned or shown; saved files
are cleaned again when the page reads them.

**Terms** (`tools/terms.js`). Read from Markdown, text and Word files and from glossary-like workbooks (file name with
glossary, acronym, abbreviation, terms or definitions):
- `Full Name (ABC)` and `ABC (Full Name)`, accepted only when the letters are the initials of the words (ignoring of, and,
  the, for, de, et and similar);
- tables with a *Term*, *Acronym* or *Abbreviation* column and a *Definition*, *Meaning*, *Description* or *Expansion*
  column;
- lines under a heading with glossary, definitions, acronyms or terms in it, shaped `**Term** – definition` or
  `Term: definition`;
- French equivalents from an English–French glossary workbook, attached to a term with the same English text.

Every expansion and every definition of a term is kept, each with its sources. A term whose meanings disagree (two
expansions, two definitions, or a definition and an expansion) is **shown as having more than one meaning, each meaning
with its sources, never resolved**: in the Terms tab, in `program_terms` (`conflicts[].meanings: [{ text, kind:
expansion|definition, sources }]`) and in the ten-minute version (one fact per meaning, "one of 2 meanings in this
notebook", each citing its own source). Meanings agree when they are the same after case, punctuation and spacing are set
aside, or when one of at least two words is contained in the other ("Interface Control Document" and "Interface Control
Document: the agreed shape of each interface"). Lookup matches the exact term first, then terms starting with the query,
then terms whose expansion contains the query.

**Reading paths** (`tools/onboarding.js`, `defaults/onboarding-paths.json`). Seven built-in roles, each a list of steps with
why, minutes and what to look for (file-name patterns). Which document is "the" one for a step:
1. a **Knowledge Inventory** (or source register) workbook, when the folder has one: the first row matching the step,
   Approved, Current, Final, Published, Baselined or Signed-off rows before others and Superseded or Retired ones last;
2. otherwise a file name matching the step, with the `Knowledge/` folder first, then the newest, then the highest version
   in the name.

`Templates/` folders and Lumen's own `Onboarding/` and `Briefings/` folders are not searched. For the plan step, an `.xml`
file counts only when it is a Microsoft Project XML (its `<Project>` element is in the Microsoft Project namespace); a
`.mpp` file always counts. A `(proposed)` or `(updated)` copy is **never picked** (it is left out altogether when its
original is there). A step with no document is shown as missing, with up to 5 other matches. An inventory that can't be
read goes unmentioned on the reading path, which then goes by file names; **the warning appears only in the ten-minute
version** (its `warnings`).

**The reading paths in the store.** They live in `data/onboarding-paths.json`, seeded from the defaults. When Lumen starts,
a saved built-in that differs from the one that ships is replaced by the shipped one (**built-in paths are refreshed on
update**); paths with no `builtin` flag are kept as they are.

**The ten-minute version.** A computed skeleton: code reads every fact, and each fact carries where it was found. Sections,
in order: *Why the program exists* (the PID's headings, two levels), *Key dates* (the next six milestones and the go-live
from the plan, and the forecast finish), *How we work* (Ways of Working headings, and the Definition of Ready and Done
items), *How it is built* (Blueprint headings), *Decisions already made* (the 5 newest accepted decisions and the last 5 RAID
decisions), *Top risks* (the 5 open risks with the highest score, with owner), *Who's who* (the 8 people with most areas,
up to 3 areas each), *Terms you'll hear* (the 25 terms found in most places) and *Your reading path*. A section with no
source says "Not found in this notebook" and is listed as not found. The AI may add one short "In short" paragraph per
section, shown labelled **Summary written by Lumen**; it is never a fact. Saved as `Onboarding/<Role name> - pack.md`, a
Word copy (`.docx`, in the program template when `Templates/Onboarding Template.dotx` exists) and `pack.json` (the version
the page and the video read). The files go through the change snapshot, so they appear in **See changes** and can be
undone.

**Quizzes.** The AI drafts questions; **code checks every one** before it is kept:
- the question needs text, four different choices and an answer from 0 to 3, and not repeat an earlier question;
- the quote must be found **word for word** in the document (case, spacing and quote marks do not matter; at least 4 words;
  one line of the document), so a paraphrase is dropped;
- the right choice's key words (words of 4 letters or more, without common filler words, and all numbers) must all appear
  in the quote, singular or plural; and the choice and the quote must agree on negation (not, no, never, without, except,
  cannot, "n't"). A choice with no key words can't be checked and is dropped.

Each dropped question gets a reason: `BAD_SHAPE`, `DUPLICATE`, `QUOTE_NOT_FOUND` or `ANSWER_NOT_SUPPORTED`, and the reply says
how many were kept and dropped. **Fewer than 3 kept questions means no quiz is saved.** A quiz is saved as
`Onboarding/Quizzes/<document name>.json` (with `(docx)`, `(md)` and so on added when two documents share a name); a new quiz
for the same document replaces the old one. Each kept question stores its quote and where it is (file, heading, line).
`save_quiz` returns `quiz` (the saved path) and a note pointing to the New here? page, and no `saved`, so no file card opens the
answers. Both write tools (`build_onboarding_pack` and `save_quiz`) refuse, saying so in plain words and writing nothing, when the
`Onboarding` folder, or a folder or file in it that they would write (`Quizzes`, the quiz file, the pack's .md, .docx or .json),
is a link or junction leading out of the notebook.

**Quiz answers stay on the server.** The page asks for the quiz and receives only each question's text and four choices. The
right answer, the quote and the place are sent only after the person answers that question. **The first answer to each
question in a round stands**: sending it again gives the same result and changes nothing. **Opening the quiz starts a new
round**; the last score stays on the page until the new round's last question is answered, when the new score replaces it.

**Progress is personal.** Stored in `data/onboarding.json` on this computer, per person (the user name in Settings) and
notebook folder: the role, each step ticked Done (when, which document and a fingerprint of it) and each quiz's last score.
Nothing is written to the notebook for progress, and a missing file starts empty. **Updated since you read it** shows when
the document's fingerprint differs from the one stored at Done, or when another document is now the one found.
**Packs, quizzes and terms are shared program material**: they live in the notebook's `Onboarding/` folder (terms are read
from the documents when asked), so the next joiner reuses them.

**Home card.** `GET /api/onboarding/offer` says whether the folder qualifies; the card appears a moment after Home opens,
unless hidden for that folder. The hidden state is kept per folder in the settings, `onboardingCardHiddenFor` (a list of
folders, compared without regard to capitals or the slash direction), saved through `PUT /api/settings`. Older settings
with the single flag `onboardingCardHidden: true` still hide the card in every folder; the next **Hide** or **Show on Home**
clears that flag (Show on Home brings the card back in every folder that was not hidden on its own). The **New here?**
link on Home is always there, hidden card or not.

## Outputs
- The page, the card and the chat replies above.
- In the notebook: `Onboarding/<Role name> - pack.md`, `.docx` and `.json`; `Onboarding/Quizzes/<document>.json`. On this
  computer: `data/onboarding.json` and `data/onboarding-paths.json`.
- In the settings: `onboardingCardHiddenFor` (folders where the Home card is hidden).
- API (same-origin, on 127.0.0.1, `workspace=` is the notebook folder):

| Route | Does |
|---|---|
| `GET /api/onboarding` | Your record for the folder (created on first use) and the list of roles |
| `PATCH /api/onboarding` | `{ workspace, role? , step?: { id, done } }`: save the role or tick or untick a step; a role not in the list is refused. Only that step changes: the record is read again just before saving, so quick ticks on several steps are all kept |
| `GET /api/onboarding/path?role=` | The reading path with the documents found, `done`, `updatedSinceDone` and each step's quiz (question count and last score); the saved role when `role` is left out |
| `GET /api/onboarding/pack?role=` | The saved ten-minute version, or `pack: null` |
| `GET /api/onboarding/offer` | `{ show }` for the Home card |
| `GET /api/onboarding/terms?q=` | Terms (50 for a query, 100 otherwise) and the conflicts |
| `GET /api/onboarding/people?q=` | Up to 5 people and the owners named only by role (empty with no query) |
| `GET /api/onboarding/quiz?file=` | The questions and four choices each, no answers; starts a new round |
| `POST /api/onboarding/quiz/answer` | `{ workspace, file, n, choice }`: `correct`, the right choice, the quote and the place, and the score after the last question |

## Acceptance criteria
- Home shows **New to this program? Start here** for a folder with a `Knowledge` folder or an inventory; **Hide** removes it
  for that folder only; **Show on Home** on the page brings it back; the **New here?** link on Home always opens the page.
- Choosing **Business analyst** lists the steps in order with the document found for each; a step with no document says
  "Not in this notebook yet" with what was looked for; and a `(proposed)` copy is never the one shown.
- **Done** survives a reload; changing the document afterwards shows **Updated since you read it**.
- A quiz page and its request contain no right answer; a wrong answer shows the quoted sentence; answering the same question
  twice changes nothing; the last answer shows the score and the path shows "Last quiz".
- A question whose quote is a paraphrase is dropped as `QUOTE_NOT_FOUND`; a question whose right choice says 65 where the
  quote says 45 is dropped as `ANSWER_NOT_SUPPORTED`; two kept questions save no quiz.
- `Owner: Dana Smith <dana@contoso.com>, 613-555-0100` gives `Dana Smith` and nothing else; `Dana Smith`, `Smith, Dana`
  and `DANA SMITH` are one person and `D. Smith` is another.
- HIP defined as two different expansions in two documents, as two disagreeing glossary rows, or as a glossary row against
  a different expansion in prose, is shown with both meanings and both sources.
- `Owner: Dana Smith, Jo Brown` gives two people; `Owner: Dana Smith, 07700 900123` gives Dana Smith and no number;
  "Steering Committee" and "TBD" give no person.
- After a ten-minute version is saved, the terms and reading paths are the same as before.
- A notebook with no PID or Blueprint shows those steps as missing, and the ten-minute version says "Not found in this
  notebook" for those sections and lists them.
- A saved built-in reading path that was changed on disk is restored on the next start; a path the person added is not.
- The page text uses "reading path", "ten-minute version", "terms", "who to ask" and "quiz", and never "index", "token",
  "session" or "CLI".

## Limits
- **Quotes must sit on one line.** A sentence that runs over two lines of the document (a wrapped paragraph in Markdown, a
  line break in Word) is not found, and its question is dropped.
- **Open at this place opens the document but does not jump to the line.** The place is shown beside it.
- **English only.** The ten-minute version and the terms patterns (headings such as Definition of Ready, words such as
  glossary and go-live) are English; the French equivalents of terms come only from an English–French glossary workbook.
- **The role word lists are fixed** (what counts as a role, a group or a placeholder rather than a person, and the
  file-name patterns of each step). A role with another name is read as a person's name, and a document called something
  else is shown as missing. A person whose surname is a group word ("Dana Office") is read as a group.
- **Quiz files hold their answers.** A quiz is saved, answers and quotes included, as JSON in the notebook's
  `Onboarding/Quizzes/` folder, so anyone who can open the folder can read the answers. The page keeps them back; the file
  does not.
- **Lumen's own folders are left out only at the top.** A folder called `Onboarding` or `Briefings` deeper in the notebook is
  read like any other.
- **Reading paths cannot be edited** in the app; the seven built-ins are restored on update.
- **A 10-digit reference number may be removed as a phone number** (for example `4155550123`) in names, topics and facts.
- A name exists only if some file says it: an owner line in the first 15 lines, a stamp, a log or a sheet. A person who is
  only mentioned in the body of a document is not found.
- Initials are never matched to full names, so a person may be listed twice.
- A quiz is only as good as the questions the AI writes: code proves each quote and key words are in the document, not that
  the question is a good one or that no other choice is also true.
- Progress is on this computer for one user name; it is not shared. A backup ([79](79-backup-and-restore.md)) holds it
  (`onboarding.json`) and the reading paths (`onboarding-paths.json`); Replace and Add bring both back.
- The ten-minute version is a saved file: it shows the facts as of when it was made. Make it again for newer facts.
- Files are read to a depth of six folders. Some files are found by name only: workbooks for the RAID log, capacity,
  roles, SCTM, backlog and glossary; `Published/publishing-log.xlsx`; and, for who to ask, plan XML files with plan,
  project, schedule or CRM in the name.

## Source
- People, terms, paths, version and quizzes: [tools/people.js](../tools/people.js), [tools/terms.js](../tools/terms.js),
  [tools/onboarding.js](../tools/onboarding.js) (`resolvePath`, `buildPack`, `checkQuiz`, `saveQuiz`, `findQuiz`,
  `quizPath`, `packPath`), [defaults/onboarding-paths.json](../defaults/onboarding-paths.json)
- Store: `onboarding-paths` (with the built-in refresh) and `onboarding` in [lib/store.js](../lib/store.js); backed up by
  [lib/backup.js](../lib/backup.js)
- Tools and labels: `who_to_ask`, `program_terms`, `onboarding_path`, `build_onboarding_pack`, `save_quiz` in
  [tools/office-mcp.js](../tools/office-mcp.js); [lib/tool-labels.js](../lib/tool-labels.js)
- Skill and agent: [skills/onboarding/SKILL.md](../skills/onboarding/SKILL.md),
  [agents/program-guide.json](../agents/program-guide.json)
- API: [lib/server/routes/onboarding.js](../lib/server/routes/onboarding.js) (listed in [server.js](../server.js))
- Page and Home card: [public/js/onboarding-path.js](../public/js/onboarding-path.js), [public/js/home.js](../public/js/home.js),
  [public/js/router.js](../public/js/router.js)
- Video of the ten-minute version: the `onboarding` kind in [tools/briefing/script.js](../tools/briefing/script.js) and
  [deck.js](../tools/briefing/deck.js), described in [99](99-video-briefings.md)
- Tests: [test/people.test.js](../test/people.test.js), [test/terms.test.js](../test/terms.test.js),
  [test/onboarding.test.js](../test/onboarding.test.js), [test/onboarding-route.test.js](../test/onboarding-route.test.js),
  [test/onboarding-card.test.js](../test/onboarding-card.test.js),
  [test/backup-onboarding.test.js](../test/backup-onboarding.test.js), [e2e/onboarding.spec.js](../e2e/onboarding.spec.js)
- Plan: [docs/plans/31-onboarding-tutor.md](../docs/plans/31-onboarding-tutor.md)
