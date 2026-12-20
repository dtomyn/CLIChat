"""Lumen explainer v7: the overview, one chapter per capability, with each update's features where they belong.

  python film/make_overview.py --storyboard  Write film/out/lumen-explainer-v7-storyboard.html (scenes, narration, lengths).
  python film/make_overview.py --check       Rehearse every scene in replay mode (no capture, no narration) and list every
                                             request the recording doesn't have yet. Builds film/recordings/v7 from the v5
                                             and what's new recordings first if it doesn't exist. Exits non-zero if anything
                                             is missing.
  python film/make_overview.py --record --resume   Replay what is recorded and send only the missing requests to the real
                                             AI engine (Claude Code), saving them.
  python film/make_overview.py --voice       Make the narration only (Kokoro, local) and print each line's length.
  python film/make_overview.py               Film the app (replaying the recording), then mix and encode
                                             film/out/lumen-explainer-v7.mp4 (plus .srt, .vtt, chapters and thumbnail).
  python film/make_overview.py --stills      Film, then save a contact sheet of frames instead of encoding.
  python film/make_overview.py --keep-frames Film and encode, but keep the frames so --refinish can re-run the edit.
  python film/make_overview.py --refinish    Re-run only the edit (trim, cold open, audio, captions, encode) from kept frames.
  --headed shows the browser window.

v5 (make_explainer.py) was filmed before the "What's new" update; v6 filmed the same capabilities from the app of that
time and wove in what that update added (the "What's new" film, make_whats_new.py): Find and search inside chats, agent
categories, replies that keep going in the background, the shared team library, undo of a reply's file changes, deleted
chats, backup and restore, "Draft it" in the workflow editor, the web switch, plain help when an engine isn't set up, the
welcome again and built-ins that update themselves. v7 adds the next update: the program map and its "Possibly out of
date" alerts with drafted updates (own chapter), video briefings (in the guided tasks chapter, with their Settings), and
the "New here?" onboarding page with the Program guide (own chapter).

The viewer is "you" and the name on screen is Alex, as in v5. Every AI answer is a genuine Claude Code answer, from the
v5 and what's new recordings or recorded once for v7 (the drafted update, the video briefing and the ten-minute version),
replayed. A briefing's captions and slide text and the ten-minute version's saved pack sit beside the file a reply names,
so the recording keeps them too (film/recordings/v7/outputs) and the replay puts them back. The film steps through the
briefing without playing it, so its narration is kept as silence (in those files and in the recorded deck), which keeps
the recording small. Azure DevOps is the offline
stand-in in film/ado-demo.js (ADO_MOCK). The team library is a throw-away folder beside the repository ("Lumen
film\\Team library"; Lumen refuses one inside its own folder). Lumen runs without GitHub Copilot in view (so Settings shows
its real "isn't set up yet" help), and is restarted once under a chapter card as if it had been updated, on the same data
and still replaying. The program map's ten-minute check is off (LUMEN_NO_MAP_WATCH), so the map is checked only when the
film asks. The shared pipeline lives in make_video.py; main() points it at this film's files, so importing this module
changes nothing there.
"""
import argparse
import html
import json
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import make_video as mv  # noqa: E402
import make_workflow_tour as wt  # noqa: E402

FILM = mv.FILM
NAME = "lumen-explainer-v7"
REC = FILM / "recordings" / "v7" / "recording.json"
OUTPUTS = REC.parent / "outputs"  # files a reply made beside the one the recording keeps
WORK = FILM / ".work-explainer-v7"
WORKSPACE = WORK / "Lumen"
VO = FILM / "vo" / "v7"
# The what's new recording was seeded from v5's, so most answers are in both: build_seed() keeps one copy of each.
SEEDS = [FILM / "recordings" / "v5" / "recording.json", FILM / "recordings" / "whats-new" / "recording.json"]
RERECORD = []
ADO_MOCK = FILM / "ado-demo.js"
# Lumen refuses a team library inside its own app folder (this repository), so the film's one sits beside it.
TEAM = mv.ROOT.parent / "Lumen film" / "Team library"
USER = "Alex"
PORT = mv.PORT
api = mv.api
COLD_TITLE = "Lumen at a glance"
# Marks logged by the scenes, and how much each is sped up in the cold open.
COLD = [("find", 1.8), ("map", 2.0), ("draft", 2.4), ("briefing", 2.2), ("approval", 3.0), ("export", 3.0)]
SERVER = None  # the running Lumen server (restarted by the "Always up to date" chapter)
MODE = "film"

CHAPTERS = {
    "why": "Why Lumen",
    "home": "Around the home screen",
    "agents": "Agents",
    "build": "Build and share your own agents",
    "samples": "Bundled samples",
    "skills": "Skills and access",
    "safety": "Safety nets",
    "prompts": "Prompts and guided tasks",
    "lifecycle": "Lifecycles and workflows",
    "onboarding": "New to a program",
    "map": "See how it all connects",
    "connectors": "Connectors and engines",
    "export": "Find it again and export it",
    "updates": "Always up to date",
    "insights": "Insights and Ask about Lumen",
    "close": "A person at every gate",
}

# ------------------------------------------------------------------ narration
LINES = {
    "cold": "Agents, skills, connectors, and guided workflows, in a friendly chat window on your own computer. Here's what Lumen can do.",
    "intro1": "Everyone on the team now has V S Code, GitHub Copilot, and the Claude command line. Powerful tools. But not everyone wants to live in a terminal.",
    "intro2": "Meet Lumen. The same AI agents and skills, behind a friendly chat window that runs on your own computer.",
    "home1": "Lumen greets you by name. Pick an agent right in the message box, or start from one of the quick prompts underneath.",
    "home2": "Along the left, the same rail as Microsoft 365 Copilot. Chat, agents, prompts, and tasks, your notebook, a program map, a guided lifecycle, insights, and samples.",
    "find1": "Or skip the menus. Press Control K from anywhere, and one box searches your agents, guided tasks, prompts, workflows, and chats.",
    "find2": "Pick a result, and Lumen takes you straight there, with the agent ready in the message box.",
    "agents1": "Agents are specialists, each with its own instructions and skills. Sixty three come built in, grouped by the kind of work they do. Project plans, security, data, and more. Or search them by what they do.",
    "agents2": "Pin the ones you use most, and they wait for you in the sidebar.",
    "agents3": "Pick an agent, like the Requirements Coach, and it offers starter prompts. Send one, and the answer streams in.",
    "bg1": "You don't have to sit and watch. Start something else, and the reply keeps going.",
    "bg2": "When it's ready, a dot marks the chat as unread, and the browser tab counts what's waiting. Lumen can even notify you in another window.",
    "agents4": "Every reply can be retried, branched into a new chat, rated, or exported, and the agent often suggests a next step.",
    "build1": "Can't find the right agent? Build your own. One sentence is enough.",
    "build2": "Lumen drafts the name, the icon, the instructions, and example requests, and switches on the skills it needs.",
    "build3": "Your new agent is saved as its own small file, easy to back up or pass to a colleague.",
    "team1": "Or share with the whole team. Choose a shared team folder in Settings, and everyone's Lumen reads its agents, guided tasks, and prompts.",
    "team2": "Shared items get their own tab and a Shared badge. Use them as they are, or make your own copy to change.",
    "team3": "And when you've built something good, Share with my team puts a copy in the folder for everyone.",
    "samples1": "Not ready to use your own files? Samples has realistic, made up projects to practise on, from project management and delivery to data, security, and change.",
    "samples2": "One click sets one up as your project folder, with the right agent and starter prompts ready to go.",
    "skills1": "Skills are what let an agent do real work. Reading and writing Excel, Microsoft Project, Word, and PowerPoint, tracing requirements, and working with Azure DevOps. Each agent has its own set.",
    "skills2": "Mention a file in your message, and Lumen brings in the skill that reads it. You can watch each step as the agent works.",
    "skills3": "Under the message box, you decide what Lumen may do. Just chat, read your files, or create and edit them.",
    "skills4": "When it edits, your original is never touched. It saves a new version, and See changes shows exactly what moved.",
    "safe1": "Changed your mind? Each reply says what it changed or created. Undo these changes puts everything back, and Redo brings the reply's version back.",
    "safe2": "Deleted a chat by mistake? The note that pops up has an Undo button.",
    "safe3": "Missed it? Deleted chats keeps them for thirty days, and Restore brings one back.",
    "safe4": "And everything you've built, agents, prompts, workflows, and chats, backs up to one file from Settings. Restore shows what a backup holds before it changes anything.",
    "prompts1": "Prompts has ready made prompts you can change before sending, like the Prompt Lab in Microsoft 365 Copilot. And you can save your own.",
    "prompts2": "Guided tasks go further. Answer a few simple questions, pick your files, and the right agent produces a finished deliverable.",
    "prompts3": "Need it every week? Set it to repeat. It waits under Tasks, and Lumen runs it while it's open.",
    "brief1": "Need to brief people who won't read a report? Video briefing turns this week's status into a narrated PowerPoint that plays itself, in a voice built into Windows.",
    "brief2": "Play it right here, with captions. Sources shows where each fact came from, and every number, date, and reference the narration speaks is checked against them. PowerPoint can save it as a video to share.",
    "brief3": "In Settings, choose the voice, and teach it how to say your team's acronyms.",
    "life1": "For bigger work, there's the guided delivery lifecycle. One click sets up the lifecycle sample, a program with requirements, designs, and a change request to work from.",
    "life2": "Six workflows come built in, from requirements to stories, to change request triage and release readiness. Each one is yours to copy.",
    "wf1": "Or build your own. Describe your process in a sentence, and Draft it suggests the stages.",
    "wf2": "Each stage shows the basics. Who does it, which agent, the instructions, and whether a person must approve it. Output checks, and reviews that send work back, wait under More options.",
    "life4": "You can even start a run from a chat. The agent proposes it, and nothing is created until you click Apply.",
    "life5": "On autopilot, ready stages start by themselves, and the run stops wherever a person's approval is needed.",
    "life6": "An agent's decision comes with its reason. And Lumen counts facts in the output itself, in code, each pointing to its file and line.",
    "life7": "Approve, and your name and the time are stamped on the document. Autopilot carries on, and the run's history records who did what.",
    "ob1": "Joining a program? Home offers New here. Pick your role, and Lumen lays out a reading path through the program's own documents, with the minutes each one takes, and Done ticks as you go.",
    "ob2": "Quiz yourself on a document. Every answer is backed by a sentence copied from it, so a wrong answer shows you exactly where to read.",
    "ob3": "Ask for the ten-minute version, and the new Program guide agent writes it, each fact followed by where it was found. It can even become a narrated video.",
    "ob4": "Terms lists the program's acronyms, each with where it's defined. Who to ask finds who looks after what, from the program's own files, and Lumen never contacts anyone.",
    "map1": "The program map reads every file in your notebook and links each requirement, design, story, test, and decision, noting the file and the cell or heading where each link is written.",
    "map2": "Look one up, and What depends on this follows every link downstream, each with where it's cited.",
    "map3": "Gaps lists what's mentioned but never defined, defined in more than one place, or not referred to at all.",
    "stale1": "And when something changes, Lumen notices. Here, the photo rule in the requirements document has changed, so everything that refers to it shows as Possibly out of date, with a count in the rail. See what changed shows the text before and after.",
    "stale2": "If an item still holds, mark it Still correct, and your name is recorded. If not, Draft an update, and an agent drafts the new section. Nothing is written until you click Apply, and then to an updated copy, never the original.",
    "conn1": "Connectors bring in your team's systems. Connect Azure DevOps once, and agents can read work items, sprints, and the wiki.",
    "conn2": "Ask how the sprint is going, and the answer comes straight from the board.",
    "conn3": "Agents can propose changes too, like a new story. It shows up as a card, and nothing is written to Azure DevOps until you click Apply.",
    "conn4": "Switch on Microsoft 365, and agents can search your documents and meetings.",
    "web1": "Working with sensitive material? Turn the web off here for every chat, or for one chat from the access menu.",
    "eng1": "Under the hood, Lumen drives the Claude command line, and GitHub Copilot is one setting away. If one isn't set up yet, Settings says so in plain words, with steps to copy for your IT team.",
    "eng2": "And Show the welcome again walks you through your name, your AI engine, and your folder once more.",
    "find3": "Looking for an earlier answer? Search looks inside your chats, too. Click a result, and the chat opens at that very message.",
    "export1": "When the work is done, take it with you. Any reply saves as Word, PowerPoint, or Markdown, with real headings, lists, and tables.",
    "export2": "Every agent exports to Microsoft 365 Copilot, or straight into V S Code for GitHub Copilot and Claude Code. Prompts export too.",
    "export3": "And every lifecycle run writes its record to Markdown and Word, with a gate pack that checks each output against its approval.",
    "up1": "When Lumen is updated, built-in agents and prompts update themselves. A short note says how many.",
    "up2": "And Lumen opens fast. Your chats are there straight away.",
    "up3": "If you changed a built-in yourself, your version is kept, and marked Update available. Compare the two side by side, then keep yours or take the new one.",
    "ins1": "Every thumbs up and down lands in Insights, so the team can see which agents and prompts are earning their keep. It all stays on this computer.",
    "ask1": "Not sure where to start? Just ask Lumen about itself. It knows every agent, prompt, workflow, and schedule on this computer.",
    "close": "Through all of it, a person stays at every gate. Agents propose, Lumen counts, and people decide.",
    "end": "Lumen. The power of AI agents, made friendly for everyone on the team.",
}

# ------------------------------------------------------------------ storyboard: (chapter, what's on screen, narration keys)
SCENES = [
    ("Lumen at a glance", "Montage, sped up: Find filling as \"budget\" is typed · the program map drawing a requirement's links · Draft it "
     "filling in a workflow's stages · a video briefing playing · an Azure DevOps change card being applied · a reply saved as Word.", ["cold"]),
    ("Why Lumen", "Title card: Lumen logo, \"AI agents for everyone at work\".", ["intro1", "intro2"]),
    ("Around the home screen", "Home screen, \"Good morning, Alex\". Zoom: the agent picker in the message box, the quick prompt tabs and a prompt.", ["home1"]),
    ("Around the home screen", "Hover down the rail: Chat, Agents, Prompts, Tasks, Notebook, Program map, Lifecycle, Insights, Samples.", ["home2"]),
    ("Around the home screen", "Hover Find (Ctrl K) → Control K → the Find dialog; type \"budget\": Agents, Guided tasks and Prompts fill in. Zoom.", ["find1"]),
    ("Around the home screen", "Arrow keys, Enter on Budget Controller → the home screen with Budget Controller in the message box. Zoom.", ["find2"]),
    ("Agents", "Agents page: zoom on the category tabs; Project plans, Security, Data, All. Search \"test\": the testing agents with their skill chips.", ["agents1"]),
    ("Agents", "⋯ on the Budget Controller → Pin to sidebar (the Requirements Coach comes pinned). Zoom on the pinned agents in the sidebar.", ["agents2"]),
    ("Agents", "New chat → agent picker → Requirements Coach; zoom on its starter prompts → send \"Write user stories for a self-service password reset\". "
     "The answer starts streaming.", ["agents3"]),
    ("Agents", "New chat while it streams: the chat keeps its live mark in the sidebar. Zoom on the sidebar.", ["bg1"]),
    ("Agents", "The reply finishes: the unread dot appears; a badge shows the browser tab's title \"(1) Lumen\". Open the chat: the dot clears.", ["bg2"]),
    ("Agents", "The answer's top for a few seconds; a suggested next step; zoom on the reply actions: retry, branch, thumbs up (clicked), save as.", ["agents4"]),
    ("Build and share your own agents", "Agents → Create agent → one sentence (UAT test scripts for a CRM rollout) → Generate. The preview fills in.", ["build1"]),
    ("Build and share your own agents", "Zoom on the preview (name, icon, instructions, example requests), then on the Capabilities toggles.", ["build2"]),
    ("Build and share your own agents", "Create: the home screen with the new agent ready. Zoom.", ["build3"]),
    ("Build and share your own agents", "Settings → Team library → Browse; type the team folder (one agent, one guided task, two prompts shared by Priya) → "
     "Use this folder. Zoom: \"Shared with you: 1 agent, 1 guided task and 2 prompts\".", ["team1"]),
    ("Build and share your own agents", "Agents → Shared tab: the Steering Pack Writer card with its Shared badge. Zoom; hover Make my own copy.", ["team2"]),
    ("Build and share your own agents", "My agents tab → ⋯ on the new UAT agent → hover \"Share with my team\".", ["team3"]),
    ("Bundled samples", "Samples page: hover the five packs.", ["samples1"]),
    ("Bundled samples", "Use this sample on the Contoso CRM pack → the \"You're in the sample\" banner; the project files drawer.", ["samples2"]),
    ("Skills and access", "Agents page: skill chips. ⋯ on the Schedule Analyst → Customize: zoom on the Capabilities toggles. Close.", ["skills1"]),
    ("Skills and access", "New chat: \"Which tasks are running late…\" + /Contoso mentions the plan; send. Zoom on the steps the agent takes.", ["skills2"]),
    ("Skills and access", "Access pill → menu: chat only, read files, create & edit files (and the web). Zoom.", ["skills3"]),
    ("Skills and access", "Guided task from the banner: Update plan from progress sheet (status date 2026-10-30) → the updated plan's file card → "
     "See changes: the File changes table. Done.", ["skills4"]),
    ("Safety nets", "Zoom on the line under the reply: \"This reply created 1 file\" · Undo these changes → the dialog → Undo changes → "
     "\"Changes undone\" with Redo. Hover Redo.", ["safe1"]),
    ("Safety nets", "Sidebar: ⋯ on the \"late tasks\" chat → Delete. Zoom on the toast \"Chat deleted · Undo\" → Undo: the chat is back.", ["safe2"]),
    ("Safety nets", "Delete it again → \"Deleted chats (1)\" → the Deleted chats dialog. Zoom → Restore.", ["safe3"]),
    ("Safety nets", "Settings → Advanced → Back up and restore: Back up now → toast. Restore from a backup… → the Restore dialog (chats, agents, "
     "guided tasks, prompts, workflows: total, new here, already here). Zoom → Cancel.", ["safe4"]),
    ("Prompts and guided tasks", "Prompts page: zoom, click through three sections; hover New prompt.", ["prompts1"]),
    ("Prompts and guided tasks", "Tasks page: the category tabs; open Plan health check: its questions and file pickers. Zoom.", ["prompts2"]),
    ("Prompts and guided tasks", "Repeat → weekly, Mondays → Save schedule → the Scheduled tab. Zoom.", ["prompts3"]),
    ("Prompts and guided tasks", "Project plans tab → Video briefing: the plan, RAID log and backlog export picked, For executives. Zoom → Send. "
     "The steps run; the briefing deck's file card with Play here and Make a video (MP4). Zoom.", ["brief1"]),
    ("Prompts and guided tasks", "Play here → the player: slide and caption; Next slide twice; Sources opens beside it. Zoom. Hover Make a video back in the chat.", ["brief2"]),
    ("Prompts and guided tasks", "Settings → 🎬 Video briefings: the Voice list; Add a word → \"SaaS\" said as \"sass\". Zoom. Close.", ["brief3"]),
    ("Lifecycles and workflows", "Samples → Use this sample on the lifecycle pack → its banner. Zoom.", ["life1"]),
    ("Lifecycles and workflows", "Lifecycle page: hover the six built-in workflows, then Copy.", ["life2"]),
    ("Lifecycles and workflows", "Create workflow → type a one-sentence process into \"Describe your process\" → Draft it → the name and stages fill in. Zoom.", ["wf1"]),
    ("Lifecycles and workflows", "Zoom on the first stage: Stage name, Done by, Agent, Instructions, Needs a person's approval. Open More options, zoom. Cancel.", ["wf2"]),
    ("Lifecycles and workflows", "New chat: \"Start a run of Change request triage…\" → the proposal card. Zoom; Apply → Open the run.", ["life4"]),
    ("Lifecycles and workflows", "The run: Autopilot on; the flow diagram as stages start.", ["life5"]),
    ("Lifecycles and workflows", "The stage waits for review: the agent's decision and the counted facts (shown, not enlarged).", ["life6"]),
    ("Lifecycles and workflows", "Approve → \"Approved by Alex\" stamp; the next stage starts; History tab. Zoom.", ["life7"]),
    ("New to a program", "Home: the card \"New to this program? Start here\". Zoom → Start here → New here?; Your role → Business analyst: the reading "
     "path, each step with its minutes and the document found. Tick Done on the PID: the bar moves. Zoom.", ["ob1"]),
    ("New to a program", "Quiz me on the Ways of Working (three questions, each checked against a sentence of the document): a wrong choice → "
     "\"Not quite. The document says:\" with the sentence and Open at this place. Zoom → Next question → the right one: \"Right.\"", ["ob2"]),
    ("New to a program", "Ten-minute version tab → Make it → a chat with the Program guide; the answer. Back to New here?: the ten-minute version in "
     "sections, each fact with where it was found. Zoom; hover Make a video.", ["ob3"]),
    ("New to a program", "Terms tab: Terms with more than one meaning here, each meaning with its source. Zoom. Who to ask: \"API\" → the "
     "Integration Analyst and the Integration Architect (the sample names roles, not people), each with where. Zoom.", ["ob4"]),
    ("See how it all connects", "(Off camera, when the lifecycle sample was set up: its map was first checked while the requirements document's photo "
     "rule, BR-004, still said 12 months, as before the sample's change to 6; the draft interface document still says 12.) "
     "Program map in the rail: the count chips (Requirements, Design, Stories, Tests, Decisions, Work items). Zoom. Hover BR-004 "
     "in the columns: its links are drawn, the rest dims.", ["map1"]),
    ("See how it all connects", "Search \"BR-004\" → its card: defined in the BRD › 3. Business requirements. What depends on this? → the items "
     "that refer to it, each \"cited in <file> › <cell or heading>\". Zoom.", ["map2"]),
    ("See how it all connects", "Gaps tab: Mentioned but not defined anywhere · Defined in more than one place · Nothing refers to these yet. Zoom.", ["map3"]),
    ("See how it all connects", "Zoom on the rail badge. Possibly out of date tab: \"BR-004 changed in BRD - Online Permit Renewal v1.3.docx\" with "
     "what refers to it → See what changed: the row before (12 months) and now (6). Zoom.", ["stale1"]),
    ("See how it all connects", "Still correct on ADR-003 (it already says 6 months): it leaves the list and the badge goes down. Draft an update on "
     "the ICD - Case API (draft) → a new chat with Lumen, the two files attached → the Approve card: the section before and after, saved as "
     "\"ICD - Case API (draft) (updated).md\". Zoom → Apply.", ["stale2"]),
    ("Connectors and engines", "Settings → Azure DevOps: organisation, project, team, wiki (the offline stand-in). Save.", ["conn1"]),
    ("Connectors and engines", "New chat with the Backlog Helper → \"How is the current sprint going?\" → the answer from the board.", ["conn2"]),
    ("Connectors and engines", "Create & edit files → ask for a new story → the proposed change card. Zoom → Apply → the result.", ["conn3"]),
    ("Connectors and engines", "(Off camera, between two clicks: Lumen starts again without the replay and without GitHub Copilot in view.) "
     "Settings: zoom on Connections, hover Microsoft 365.", ["conn4"]),
    ("Connectors and engines", "Settings: zoom on \"Let Lumen use the web\".", ["web1"]),
    ("Connectors and engines", "AI engine: Claude Code ready; GitHub Copilot \"isn't set up on this computer yet\" → How to set this up: numbered steps. "
     "Zoom; hover \"Copy these steps for my IT team\".", ["eng1"]),
    ("Connectors and engines", "Show the welcome again → the welcome opens. Zoom → close it.", ["eng2"]),
    ("Find it again and export it", "Sidebar search \"help desk\" → an \"In messages\" result in the password reset chat. Zoom → click: the chat opens at that answer.", ["find3"]),
    ("Find it again and export it", "Save as → Word document → the file card. Zoom.", ["export1"]),
    ("Find it again and export it", "Agents: ⋯ → Export to Microsoft 365 Copilot (dialog), ⋯ → Use in VS Code (dialog); hover Engineering packs; Prompts: hover Export.", ["export2"]),
    ("Find it again and export it", "Lifecycle: the run → Run record dialog. Zoom. Hover Gate pack.", ["export3"]),
    ("Always up to date", "Chapter card while Lumen is restarted as after an update. Zoom on the toast \"1 built-in agent or prompt was updated.\"", ["up1"]),
    ("Always up to date", "Home screen: the chats are there at once. Hover the chat list.", ["up2"]),
    ("Always up to date", "Agents, search \"requirements coach\": Update available → the dialog compares \"Your version\" and the new one. Zoom → Keep mine.", ["up3"]),
    ("Insights and Ask about Lumen", "Insights: the agents and prompts tables with this film's thumbs up. Zoom.", ["ins1"]),
    ("Insights and Ask about Lumen", "New chat with the Lumen agent: \"Which agent should I use to check our budget against actuals?\" → the answer.", ["ask1"]),
    ("A person at every gate", "Card: \"Agents propose. Lumen counts. People decide.\" with pills.", ["close"]),
    ("End", "End card: Lumen, the capability pills (now with the program map, New here? and video briefings), \"Try it yourself in your browser, nothing to install · dtomyn.github.io/CLIChat\".", ["end"]),
]

# ------------------------------------------------------------------ requests (all replay from the v5 and what's new recordings)
ASK_LATE = "Which tasks are running late, and who owns them? Keep it short. "  # + "/Contoso" file mention (v5)
ADO_STORY = ("Add a story under feature #210 so citizens can download a PDF receipt after paying. Tag it FD-012, 2 story points, "
             "Sprint 5, with Given/When/Then acceptance criteria.")  # v5
ASK_LUMEN = "Which agent should I use to check our budget against actuals?"  # v5
DESCRIBE = "Assess a change request, have the change manager approve it, then update the training plan and write a short note for the people affected."  # what's new
SEARCH = "help desk"  # in the Requirements Coach's recorded answer, not in any chat title
NEW_AGENT = "Helps me write clear UAT test scripts for our CRM rollout"  # v5
AIDLC = WORKSPACE / "Online Permit Renewal (AIDLC sample)"
CRM = WORKSPACE / "Contoso CRM Migration (demo)"

# "See how it all connects": the sample's own change to the photo rule (BR-004, 12 → 6 months; see its START HERE.md),
# made to happen after the map's first check. The draft interface document is given the old rule, so its update is real.
BRD = "Knowledge/BRD - Online Permit Renewal v1.3.docx"
PHOTO_NOW, PHOTO_BEFORE = "taken within the last 6 months.", "taken within the last 12 months."
ICD = "Integration/ICD - Case API (draft).md"
ICD_NOW = "and upload photos in the case management platform"
ICD_FILM = "and upload photos (taken within the last 12 months) in the case management platform"
ICD_ID = f"DOC:{ICD}"
STILL_CORRECT = "ADR-003"  # it already gives the new rule

# "New to a program": a quiz on the Ways of Working, checked by Lumen's own code against the document (each quote is a
# line of it), as e2e/onboarding.spec.js does; the role chosen; and who to ask about what.
WOW = "Knowledge/Ways of Working - Delivery.md"
QUIZ = [
    {"q": "How big can a story be and still be Ready?", "choices": ["8 points", "13 points", "20 points", "40 points"], "answer": 0,
     "quote": "Small enough to finish in one sprint (≤ 8 points)."},
    {"q": "How soon are linked design elements reviewed after a requirement changes?",
     "choices": ["Within 5 business days", "Within 10 business days", "Within 1 business day", "Within 20 business days"], "answer": 0,
     "quote": "All linked design elements and stories are reviewed within 5 business days."},
    {"q": "How is AI-generated content marked until someone signs it off?", "choices": ["Draft (AI)", "Final", "Approved", "Published"], "answer": 0,
     "quote": 'AI-generated content is marked "Draft (AI)" until a named approver signs it off.'},
]
ROLE = "Business analyst"
ASK_WHO = "API"  # the sample names owners by role: the Integration Analyst (ICD) and the Integration Architect (API Standards)

# The team library: what a colleague, Priya, has shared (fictional; as in the what's new film).
SHARED_BY, SHARED_AT = "Priya", "2026-12-09T15:20:00.000Z"
TEAM_ITEMS = {
    "agents/steering-pack-writer.json": {
        "name": "Steering Pack Writer", "emoji": "🧾", "color": "violet", "category": "Projects",
        "tagline": "Turns this week's status into a steering committee pack",
        "description": "Reads the plan, the RAID log and the budget tracker and drafts the steering committee pack in our team's format.",
        "instructions": "You write steering committee packs for our delivery team. Lead with the decisions needed, then status, risks and budget. Keep it to one page per project.",
        "starters": ["Draft this week's steering pack from my project folder", "What decisions should I ask the steering committee for?"],
        "skills": ["excel", "ms-project"],
    },
    "tasks/weekly-status-email.json": {
        "name": "Weekly status email", "emoji": "✉️", "category": "Project plans", "assistantId": "status-reporter",
        "description": "Our team's Friday status email, from the project plan.",
        "fields": [{"key": "plan", "label": "Project plan", "type": "file", "accept": ".mpp,.xml"}],
        "template": "Write our weekly status email from {{plan}}: three highlights, what slipped and why, and the decisions we need.",
    },
    "prompts/steering-summary.json": {"title": "Steering committee summary", "text": "Summarize [file] for the steering committee in five bullets, with the decisions we need.", "topic": "Summarize", "group": "Team"},
    "prompts/risk-review-questions.json": {"title": "Risk review questions", "text": "List the questions I should ask the risk owners in [file] before Thursday's review.", "topic": "Review", "group": "Team"},
}

# "Always up to date": the built-in whose saved copy looks one release older (replaced at start-up, counted in the toast),
# and the one the person changed (kept, marked Update available).
OLDER_AGENT, OLDER_TAGLINE = "budget-controller", "Budgets and forecasts in Excel"
MINE_AGENT, MINE_TAGLINE = "requirements-coach", "User stories the way our CRM team writes them"

CHATS = {}  # chats the film comes back to: "coach", "late", "plan" -> id


# ------------------------------------------------------------------ recording seed
def build_seed():
    """mv.build_seed (the seeds merged, paths remapped to this film's work folder), then one copy of each answer: the
    what's new recording starts with v5's answers, so a plain merge would hold most of them twice."""
    counts = mv.build_seed()
    rec = json.loads(REC.read_text(encoding="utf-8"))
    for bucket in ("runs", "completes"):
        for key, answers in rec.get(bucket, {}).items():
            seen, keep = set(), []
            for a in answers:
                sig = json.dumps(a, sort_keys=True)
                if sig not in seen:
                    seen.add(sig)
                    keep.append(a)
            rec[bucket][key] = keep
    REC.write_text(json.dumps(rec, indent=1), encoding="utf-8")
    return {**counts, "kept": {b: sum(len(v) for v in rec[b].values()) for b in ("runs", "completes")}}


# ------------------------------------------------------------------ server
def server_env(replay=True):
    """The recording or the replay; or (replay=False) neither, and no GitHub Copilot in view: the replay reports every
    engine as installed, so Settings shows its "isn't set up yet" help only without it. Nothing is asked of the AI
    engine while Lumen runs that way."""
    env = {**os.environ, "PORT": str(PORT), "LUMEN_DATA": str(WORK / "data"), "ADO_MOCK": str(ADO_MOCK), "LUMEN_NO_MAP_WATCH": "1"}
    if not replay:
        return without_copilot(env)
    if MODE == "record":
        return {**env, "LUMEN_RECORD_RESUME": "1", "LUMEN_RECORD": str(REC)}
    env.update({"LUMEN_REPLAY": str(REC), "LUMEN_REPLAY_CPS": "1500", "LUMEN_REPLAY_STEP_MS": "650", "LUMEN_REPLAY_COMPLETE_MS": "1400"})
    return env


def without_copilot(env):
    """Lumen's view of this computer without GitHub Copilot, so Settings shows its "isn't set up yet" help: every PATH
    folder that holds it left out, and the app-data folders where Lumen also looks for it pointed at an empty folder."""
    keep = [p for p in env.get("PATH", "").split(os.pathsep) if p and not any((pathlib.Path(p) / n).exists() for n in ("copilot", "copilot.exe", "copilot.cmd"))]
    empty = WORK / "no-copilot"
    empty.mkdir(parents=True, exist_ok=True)
    return {**env, "PATH": os.pathsep.join(keep), "COPILOT_CLI_PATH": str(empty / "copilot.exe"), "LOCALAPPDATA": str(empty), "APPDATA": str(empty)}


def launch(log=None, replay=True):
    global SERVER
    with socket.socket() as s:  # a stale server on this port would silently take every request
        if s.connect_ex(("127.0.0.1", PORT)) == 0:
            sys.exit(f"Port {PORT} is already in use. Stop whatever is listening there and try again.")
    out = open(log, "a", encoding="utf-8") if log else None
    SERVER = subprocess.Popen(["node", "server.js"], cwd=mv.ROOT, env=server_env(replay), stdout=out, stderr=subprocess.STDOUT if out else None)
    for _ in range(80):
        if SERVER.poll() is not None:
            sys.exit("The Lumen server exited during startup.")
        try:
            api("GET", "/api/status")
            return SERVER
        except Exception:
            time.sleep(0.25)
    sys.exit("The Lumen server didn't answer.")


def stop_server():
    if SERVER and SERVER.poll() is None:
        SERVER.terminate()
        try:
            SERVER.wait(15)
        except subprocess.TimeoutExpired:
            SERVER.kill()
    for _ in range(40):  # wait until the port is free again
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", PORT)) != 0:
                return
        time.sleep(0.25)


def start_server(resume=False, log=None):
    """A fresh data folder, workspace and team library folder (not yet chosen), Alex, and the replay or the recording."""
    shutil.rmtree(WORK / "data", ignore_errors=True)
    shutil.rmtree(WORKSPACE, ignore_errors=True)
    shutil.rmtree(TEAM, ignore_errors=True)
    WORKSPACE.mkdir(parents=True)
    write_team_library()
    if log:
        pathlib.Path(log).write_text("", encoding="utf-8")
    if MODE == "record":
        REC.parent.mkdir(parents=True, exist_ok=True)
        if not resume or not REC.exists():
            shutil.rmtree(REC.parent, ignore_errors=True)
            print("seeded", build_seed(), flush=True)
    elif not REC.exists():
        print("seeded", build_seed(), flush=True)
    launch(log)
    api("PUT", "/api/settings", {"onboarded": True, "userName": USER, "workspace": str(WORKSPACE), "access": "read", "model": "default",
                                 "theme": "light", "providerId": "claude-cli"})
    return SERVER


def write_team_library():
    for rel, item in TEAM_ITEMS.items():
        path = TEAM / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({**item, "sharedBy": SHARED_BY, "sharedAt": SHARED_AT}, indent=2), encoding="utf-8")


def age_builtins():
    """With Lumen stopped: make one built-in agent's saved copy look like the previous release's (never changed by the
    person, no fingerprint recorded, so start-up replaces it), and mark another as changed by the person while the shipped
    one changed since (so it is kept and marked Update available)."""
    agents = WORK / "data" / "agents"
    older = json.loads((agents / f"{OLDER_AGENT}.json").read_text(encoding="utf-8"))
    older["tagline"] = OLDER_TAGLINE
    older.pop("updatedAt", None)
    (agents / f"{OLDER_AGENT}.json").write_text(json.dumps(older, indent=2), encoding="utf-8")
    mine = json.loads((agents / f"{MINE_AGENT}.json").read_text(encoding="utf-8"))
    mine["tagline"] = MINE_TAGLINE
    mine["updatedAt"] = int(time.time() * 1000) - 86400000 * 12
    (agents / f"{MINE_AGENT}.json").write_text(json.dumps(mine, indent=2), encoding="utf-8")
    book = WORK / "data" / "builtins.json"
    rec = json.loads(book.read_text(encoding="utf-8")) if book.exists() else {}
    rec.setdefault("agents", {}).pop(OLDER_AGENT, None)
    rec["agents"][MINE_AGENT] = "0000000000000000"  # the shipped version it was changed from, before this "update"
    book.write_text(json.dumps(rec, indent=1), encoding="utf-8")


def set_docx_text(path, old, new):
    """Replace one sentence in a Word file's body (it sits whole in one run in the sample's BRD)."""
    import zipfile
    src = pathlib.Path(path)
    tmp = src.with_suffix(".tmp")
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == "word/document.xml":
                text = data.decode("utf-8")
                if text.count(old) != 1:
                    raise RuntimeError(f"{src.name}: expected {old!r} once")
                data = text.replace(old, new).encode("utf-8")
            zout.writestr(item, data)
    tmp.replace(src)


def prepare_map():
    """Off camera, right after the lifecycle sample is set up: the map's first check sees the requirements document as it
    was before the sample's change to the photo rule (12 months), then the document is put back as shipped (6 months), so
    opening the Program map notices the change. The draft interface document keeps the old rule, for "Draft an update"."""
    icd = AIDLC / ICD
    text = icd.read_text(encoding="utf-8")
    if ICD_NOW not in text:
        raise RuntimeError(f"{ICD}: the sentence to change has moved")
    icd.write_text(text.replace(ICD_NOW, ICD_FILM, 1), encoding="utf-8")
    set_docx_text(AIDLC / BRD, PHOTO_NOW, PHOTO_BEFORE)
    api("POST", "/api/map/build", {})
    shutil.copyfile(mv.ROOT / "samples" / "aidlc" / BRD, AIDLC / BRD)


def seed_quiz():
    """A quiz on the Ways of Working, through Lumen's own check (each quote must be a line of the document) and save."""
    script = ("const o = require('./tools/onboarding'); const [root, file, qs] = JSON.parse(process.argv[1]);"
              "o.checkQuiz(file, qs, { root }).then(({ kept }) => { if (kept.length !== qs.length) throw new Error('quiz: ' + kept.length + ' kept');"
              "o.saveQuiz(root, file, kept); console.log(kept.length); }).catch((e) => { console.error(e.message); process.exit(1); });")
    subprocess.run(["node", "-e", script, json.dumps([str(AIDLC), WOW, QUIZ])], cwd=mv.ROOT, check=True, capture_output=True, text=True)


def save_outputs(name, folder):
    """Record mode: keep a copy of what a reply made beside the file the recording keeps (a briefing's captions and
    slide text, the ten-minute version's pack), the first time only. The deck is in the recording already, and the
    narration is kept as a second of silence per slide: the film steps through the slides and never plays it."""
    store = OUTPUTS / name
    if MODE == "record" and not store.exists() and pathlib.Path(folder).exists():
        shutil.copytree(folder, store, ignore=shutil.ignore_patterns("*.pptx"))
        for wav in store.rglob("*.wav"):
            silence(wav)
        for deck in (REC.parent / "artifacts").glob("*.pptx"):  # the recording's copy of the deck: its narration too
            silent_deck(deck)


def silent_deck(path):
    """A deck's embedded narration (ppt/media/*.wav) as a second of silence each; everything else is kept as it is."""
    import io
    import zipfile
    src = pathlib.Path(path)
    tmp = src.with_suffix(".tmp")
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename.startswith("ppt/media/") and item.filename.lower().endswith(".wav"):
                buf = io.BytesIO()
                silence(buf)
                data = buf.getvalue()
            zout.writestr(item, data)
    tmp.replace(src)


def silence(path, seconds=1, rate=8000):
    import wave
    with wave.open(path if hasattr(path, "write") else str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\0\0" * rate * seconds)


def restore_outputs(name, folder):
    """Put a reply's kept outputs back (a replayed answer brings back only the file it names)."""
    store = OUTPUTS / name
    if store.exists():
        shutil.copytree(store, folder, dirs_exist_ok=True)


def restart_without_replay(log=None):
    """Lumen ends and starts again on the same data, without the replay and without GitHub Copilot in view."""
    stop_server()
    launch(log, replay=False)


def restart_as_updated(log=None):
    """Lumen ends and starts again on the same data, as after an update (older built-ins), replaying again."""
    stop_server()
    age_builtins()
    launch(log)


def backup_zip():
    """A backup made through Lumen's own Back up now route, saved where the film can pick it in the file chooser."""
    req = urllib.request.Request(f"http://localhost:{PORT}/api/backup", headers={"Host": f"localhost:{PORT}"})
    with urllib.request.urlopen(req, timeout=60) as r:
        name = "Lumen backup.zip"
        disp = r.headers.get("content-disposition") or ""
        if 'filename="' in disp:
            name = disp.split('filename="', 1)[1].split('"', 1)[0]
        path = WORK / "downloads" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(r.read())
    return path


# ------------------------------------------------------------------ helpers
LOGO = mv.LOGO


def chapter_card(d, key, persist=False, hold=1.3):
    """Start a chapter with a short title card; `persist` keeps it up (for off-camera set-up) until d.uncard()."""
    d.third(None)
    d.chapter(CHAPTERS[key])
    d.card(f'<div class="kicker rise">What Lumen can do</div><h1 class="rise" style="animation-delay:.15s"><em>{CHAPTERS[key]}</em></h1>',
           persist=persist, hold=hold)
    if not persist:
        d.uncard(700)


def hold_answer(d, seconds=3.0):
    """Show the top of the latest answer for a few seconds: enough to see it's real, not to read it."""
    d.reveal(".msg.assistant:last-child .md", "start", 0.8)
    d.wait(seconds)


def go(d, nav):
    d.click(f'.nav-item[data-nav="{nav}"]')
    d.wait(0.7)


def close_modal(d):
    """Close the dialog on top with its own X (if one is still open: some close themselves)."""
    if d.exists("#modalRoot .modal-backdrop:last-child .modal-head [data-x]"):
        d.click("#modalRoot .modal-backdrop:last-child .modal-head [data-x]")
        d.wait(0.4)


def current_chat(page):
    page.wait_for_function("() => location.hash.includes('c/')", timeout=30000)
    return page.evaluate("location.hash.split('c/')[1]")


def clear_search(d, sel):
    d.page.fill(sel, "")
    d.page.locator(sel).dispatch_event("input")
    d.wait(0.4)


def run_click(d, target, ms=750):
    """Click on a run's page, which redraws itself every few seconds while a stage runs: an element redrawn while the
    pointer moves to it is found again once."""
    for attempt in (1, 2):
        try:
            return d.click(target, ms)
        except TypeError:  # its box vanished mid-way (make_video's Director.center)
            if attempt == 2:
                raise
            d.page.wait_for_timeout(400)


def agent_tab(d, tab):
    if d.exists(f'[data-agent-tab="{tab}"]'):
        d.click(f'[data-agent-tab="{tab}"]', 500)
        d.wait(0.5)


# ------------------------------------------------------------------ chapters
def why(d):
    page = d.page
    page.evaluate("Film.hideCursor(true)")
    d.chapter(CHAPTERS["why"])
    d.card(f'<div class="logo rise">{LOGO}</div><h1 class="rise" style="animation-delay:.2s"><em>Lumen</em></h1>'
           f'<p class="rise" style="animation-delay:.45s">AI agents for everyone at work</p>', hold=1.2)
    d.mark("title", "start")
    d.say("intro1")
    d.wait_voice()
    d.say("intro2")
    d.wait(1.5)
    d.uncard(1000)
    page.evaluate("Film.hideCursor(false)")
    d.wait_voice()


def home(d):
    page = d.page
    d.chapter(CHAPTERS["home"])
    d.zoom(".home-inner", 1.3, 1100, pad=40)
    d.say("home1")
    d.wait(0.6)
    d.hover("#assistantPill", 700)
    d.wait(0.6)
    for i in range(min(3, page.locator(".qp-tab:not(.more)").count())):
        d.hover(page.locator(".qp-tab:not(.more)").nth(i), 500)
        d.wait(0.25)
    d.hover(".qp-item", 600)
    d.wait_voice()
    d.unzoom(800)
    d.say("home2")
    for nav in ["home", "assistants", "prompts", "recipes", "files", "map", "runs", "insights", "samples"]:
        sel = f'.rail-item[data-nav="{nav}"]' if nav != "files" else "#filesNavBtn"
        if d.exists(sel):
            d.hover(sel, 380)
            d.wait(0.3)
    d.wait_voice()

    d.say("find1")
    d.hover("#findBtn", 600)
    d.zoom(".find-btn", 2.2, 700, pad=40)
    d.wait(0.6)
    d.unzoom(500)
    d.mark("find", "start")
    d.key("Control+k")
    page.wait_for_selector(".find-input")
    d.wait(0.5)
    d.type("budget", 0.13)
    d.wait(0.7)
    d.zoom(".modal.find-modal", 1.3, 800, pad=20)
    d.mark("find", "end")
    d.wait_voice()
    d.say("find2")
    for k in ("ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp"):
        d.key(k)
        d.wait(0.4)
    d.unzoom(500)
    d.key("Enter")
    page.wait_for_selector(".greeting")
    d.wait(0.6)
    d.zoom(".composer", 1.5, 800, pad=60)
    d.wait_voice()
    d.unzoom(600)


def agents(d):
    page = d.page
    chapter_card(d, "agents")
    go(d, "assistants")
    agent_tab(d, "All")
    d.mark("picker", "start")
    d.say("agents1")
    d.zoom(".page-inner", 1.2, 800, pad=10)
    d.wait(0.6)
    d.unzoom(500)
    d.zoom(".agent-tabs", 1.5, 800, pad=30)
    for tab in ("Project plans", "Security", "Data"):
        agent_tab(d, tab)
        d.wait(0.2)
    d.unzoom(500)
    agent_tab(d, "All")
    d.click("#agentSearch", 500)
    d.type("test")
    d.wait(0.6)
    d.zoom(".page-inner", 1.2, 800, pad=10)
    d.wait(1.0)
    d.unzoom(500)
    d.mark("picker", "end")
    d.wait_voice()
    clear_search(d, "#agentSearch")
    d.say("agents2")
    d.click('[data-assistant-menu="budget-controller"]')  # the Requirements Coach is pinned already, out of the box
    d.wait(0.5)
    d.click('.menu-item:has-text("Pin to sidebar")')
    d.wait(0.7)
    d.zoom("#agentList", 1.8, 700, pad=30)
    d.wait_voice()
    d.unzoom(500)

    d.click("#newChatBtn")
    d.wait(0.5)
    d.say("agents3")
    d.click("#assistantPill")
    d.wait(0.5)
    d.type("requirements")
    d.wait(0.5)
    d.click('.menu-item:has-text("Requirements Coach")')
    d.wait(0.7)
    d.zoom(".qp", 1.5, 800, pad=30)
    d.wait(0.6)
    d.click('[data-qp="starter:requirements-coach:0"]')
    d.wait(0.4)
    d.unzoom(500)
    d.click("#sendBtn")
    page.wait_for_selector(".msg.assistant .md", timeout=60000)
    CHATS["coach"] = current_chat(page)
    d.wait_voice()
    d.wait(0.6)

    # Replies keep going in the background
    d.say("bg1")
    d.click("#newChatBtn", 600)
    page.wait_for_selector(".greeting")
    d.wait(0.4)
    d.zoom("#convList", 1.7, 700, pad=20)
    d.wait_voice()
    page.wait_for_selector("#convList .conv .unread-dot", timeout=180000)
    d.say("bg2")
    d.wait(0.5)
    d.js("() => Film.badge('🗂️ Browser tab: ' + document.title)")
    d.wait_voice()
    d.js("() => Film.badge(null)")
    d.unzoom(500)
    d.click(f'#convList .conv[data-cid="{CHATS["coach"]}"]')
    page.wait_for_selector(".msg.assistant .msg-actions", timeout=30000)
    d.wait(0.4)
    d.stamp("Write user stories for a self-service password reset")
    hold_answer(d, 2.5)

    d.say("agents4")
    if d.exists(".msg.assistant:last-child .suggest-chips"):
        d.reveal(".msg.assistant:last-child .suggest-chips", "center", 0.7)
        d.hover(".msg.assistant:last-child .suggest-chip", 600)
        d.wait(0.4)
    d.reveal(".msg.assistant:last-child .msg-actions", "center", 0.7)
    d.zoom(".msg.assistant:last-child .msg-actions", 1.7, 800, pad=40)
    d.hover(".msg.assistant:last-child [data-retry]", 500)
    d.wait(0.2)
    d.hover(".msg.assistant:last-child [data-branch]", 500)
    d.wait(0.2)
    d.click(".msg.assistant:last-child [data-rate='up']", 500)  # Insights shows it later
    d.wait(0.2)
    d.hover(".msg.assistant:last-child [data-save-as]", 500)
    d.wait_voice()
    d.unzoom(600)


def build(d):
    page = d.page
    chapter_card(d, "build")
    go(d, "assistants")
    d.say("build1")
    d.click(".page-head [data-new-assistant]")
    d.wait(0.5)
    d.click("#magicInput", 500)
    d.type(NEW_AGENT)
    d.click("#magicBtn")
    page.wait_for_function("() => { const b = document.querySelector('#magicBtn'); return b && !b.disabled; }", timeout=180000, polling=200)
    d.wait(0.3)
    d.wait_voice()
    d.zoom("#previewPane", 1.55, 900, pad=30)
    d.say("build2")
    d.wait(1.0)
    d.unzoom(600)
    d.js("() => document.querySelector('#fSkills')?.scrollIntoView({ behavior: 'smooth', block: 'center' })")
    d.wait(0.9)
    d.mark("skills", "start")
    d.zoom("#fSkills", 1.4, 800, pad=20)
    d.wait(1.0)
    d.unzoom(600)
    d.mark("skills", "end")
    d.wait_voice()
    d.click(".modal-foot .btn.grad")
    page.wait_for_selector(".home .greeting")
    d.say("build3")
    d.wait(0.6)
    d.zoom(".home-inner", 1.3, 800, pad=30)
    d.wait_voice()
    d.unzoom(600)

    # The team library
    d.say("team1")
    d.click("#settingsBtn")
    page.wait_for_selector("#teamField")
    page.wait_for_timeout(900)  # Settings fills in its engine and connection lines just after it opens
    d.reveal("#teamField", "center", 0.6)
    page.wait_for_timeout(600)
    d.click("#sTeamBrowse")
    page.wait_for_selector("#fpPath")
    d.wait(0.6)
    d.click("#fpPath", 500)
    page.keyboard.press("Control+a")
    d.type(str(TEAM), 0.015)
    d.key("Enter")
    d.wait(0.5)
    d.click('.modal-foot button:has-text("Use this folder")')
    page.wait_for_selector("#teamField .team-counts", timeout=60000)
    d.wait(0.4)
    d.reveal("#teamField", "center", 0.6)
    d.zoom("#teamField", 1.6, 800, pad=30)
    d.wait(1.0)
    d.wait_voice()
    d.unzoom(500)
    close_modal(d)

    d.say("team2")
    go(d, "assistants")
    agent_tab(d, "Shared")
    d.wait(0.4)
    d.zoom(".page-inner", 1.3, 800, pad=10)
    d.wait(0.6)
    d.unzoom(500)
    d.hover("[data-copy-assistant]", 600)
    d.wait_voice()

    d.say("team3")
    agent_tab(d, "My agents")
    d.wait(0.4)
    d.click(".page-inner [data-assistant-menu]")
    d.wait(0.5)
    d.zoom(".menu", 1.6, 700, pad=30)
    d.hover('.menu-item:has-text("Share with my team")', 600)
    d.wait_voice()
    d.unzoom(500)
    d.key("Escape")
    d.wait(0.3)
    agent_tab(d, "All")


def samples(d):
    page = d.page
    chapter_card(d, "samples")
    go(d, "samples")
    d.say("samples1")
    d.zoom(".card-grid", 1.2, 800, pad=20)
    for i in range(page.locator(".card-grid .sample-card").count()):
        d.hover(page.locator(".card-grid .sample-card").nth(i), 500)
        d.wait(0.4)
    d.wait_voice()
    d.unzoom(500)
    d.say("samples2")
    d.click('[data-install-demo="crm"]')
    page.wait_for_selector(".demo-banner")
    d.wait(0.8)
    d.zoom(".demo-banner", 1.45, 800, pad=30)
    d.wait(1.2)
    d.unzoom(500)
    d.click(".demo-banner [data-open-drawer]")
    d.wait(0.8)
    d.zoom("#filesDrawer", 1.35, 800)
    d.wait_voice()
    d.unzoom(500)
    d.click("[data-close-drawer]")
    d.wait(0.4)


def skills(d):
    page = d.page
    chapter_card(d, "skills")
    go(d, "assistants")
    agent_tab(d, "All")
    d.say("skills1")
    d.reveal(".skill-chips", "center", 0.6)
    d.zoom(".page-inner", 1.25, 800, pad=10)
    d.hover(".skill-chip", 600)
    d.wait(0.8)
    d.unzoom(500)
    d.click('[data-assistant-menu="schedule-analyst"]')
    d.wait(0.5)
    d.click('.menu-item:has-text("Customize")')
    page.wait_for_selector("#fSkills", timeout=30000)
    d.js("() => document.querySelector('#fSkills')?.scrollIntoView({ behavior: 'smooth', block: 'center' })")
    d.wait(0.9)
    d.zoom("#fSkills", 1.4, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)
    wt.close_modal(d)

    d.click("#newChatBtn")
    d.wait(0.5)
    d.click("#input", 500)
    d.type(ASK_LATE, 0.03)
    d.say("skills2")
    d.type("/Contoso", 0.09)
    page.wait_for_selector(".mention-menu .menu-item", timeout=15000)
    d.wait(0.4)
    d.zoom(".composer", 1.5, 800, pad=120)
    d.wait(0.6)
    d.key("Enter")
    d.wait(0.5)
    d.unzoom(500)
    before = d.replies()
    d.key("Enter")
    d.wait(1.4)
    if d.exists(".msg.assistant:last-child .steps"):
        d.js("() => document.querySelector('.msg.assistant:last-child .steps-head')?.click()")
        d.zoom(".msg.assistant:last-child .steps", 1.4, 800, pad=40)  # the tools it used, not the answer
    d.wait_reply(before)
    CHATS["late"] = current_chat(page)
    d.wait_voice()
    d.unzoom(500)
    hold_answer(d, 2.5)

    d.say("skills3")
    d.click("#accessPill")
    d.wait(0.5)
    d.zoom(".menu", 1.6, 700, pad=30)
    d.wait_voice()
    d.unzoom(500)
    d.key("Escape")
    d.wait(0.3)

    d.click("#newChatBtn")
    d.wait(0.6)
    d.click('.demo-actions [data-recipe="plan-update-progress"]')
    d.wait(0.8)
    d.click('.modal [data-field="status"]', 500)
    d.type("2026-10-30")
    before = d.replies()
    d.click(".modal-foot .btn.grad")
    d.say("skills4")
    d.wait_reply(before)
    CHATS["plan"] = current_chat(page)
    d.stamp("Update the project plan")
    d.reveal(".msg.assistant:last-child .file-cards", "center", 0.8)
    d.zoom(".msg.assistant:last-child .file-cards", 1.8, 800, pad=40)
    d.wait(0.5)
    d.unzoom(500)
    d.click(".msg.assistant:last-child [data-diff-file]")
    page.wait_for_selector(".modal .diff-table, .modal:has-text('File changes'), .modal .file-picker", timeout=30000)
    if d.exists(".modal .file-picker"):
        # Today's Lumen asks what to compare a newly created "(updated)" copy with, instead of pairing it with its
        # original by name as it did before: pick the original plan.
        d.wait(0.6)
        pick = page.locator(".modal .file-picker label", has_text="Contoso CRM Migration.xml").first
        pick.scroll_into_view_if_needed()
        d.wait(0.3)
        d.hover(pick, 600)
        d.log("click")
        pick.locator("input").check()
        d.wait(0.4)
        d.click('.modal-foot button:has-text("Choose")', 500)
        page.wait_for_selector(".modal .diff-table, .modal:has-text('File changes')", timeout=30000)
    d.wait(2.0)
    d.wait_voice()
    d.click('.modal-foot button:has-text("Done")')
    d.wait(0.3)


def safety(d):
    page = d.page
    chapter_card(d, "safety")
    # Undo a reply's file changes: the plan update just made
    page.wait_for_selector(".msg.assistant:last-child [data-changes-line]", timeout=30000)
    d.say("safe1")
    d.reveal(".msg.assistant:last-child [data-changes-line]", "center", 0.7)
    d.zoom(".msg.assistant:last-child [data-changes-line]", 1.8, 800, pad=40)
    d.wait(0.6)
    d.unzoom(400)
    d.click(".msg.assistant:last-child [data-undo-changes]")
    page.wait_for_selector('.modal-foot button:has-text("Undo changes")')
    d.wait(0.4)
    d.zoom(".modal-backdrop:last-child .modal", 1.4, 600, pad=20)
    d.wait(0.5)
    d.unzoom(400)
    d.click('.modal-foot button:has-text("Undo changes")')
    page.wait_for_selector(".msg.assistant:last-child [data-changes-line].undone")
    d.reveal(".msg.assistant:last-child [data-changes-line]", "center", 0.5)
    d.zoom(".msg.assistant:last-child [data-changes-line]", 1.8, 700, pad=40)
    d.hover(".msg.assistant:last-child [data-redo-changes]", 600)
    d.wait_voice()
    d.unzoom(500)

    # Deleted chats: Undo, then Restore
    row = f'#convList .conv[data-cid="{CHATS["late"]}"]'
    d.say("safe2")
    d.hover(row, 500)
    d.click(f'{row} [data-conv-menu]', 500)
    d.wait(0.4)
    d.click('.menu-item:has-text("Delete")', 500)
    page.wait_for_selector(".toast .toast-action")
    d.wait(0.4)
    d.zoom("#toasts", 1.8, 600, pad=30)
    d.wait(0.6)
    d.click(".toast .toast-action", 600)
    page.wait_for_selector(row)
    d.unzoom(500)
    d.wait_voice()

    d.say("safe3")
    d.hover(row, 500)
    d.click(f'{row} [data-conv-menu]', 500)
    d.wait(0.4)
    d.click('.menu-item:has-text("Delete")', 500)
    page.wait_for_selector("[data-open-trash]")
    d.wait(0.5)
    d.click("[data-open-trash]")
    page.wait_for_selector(".trash-row [data-restore]")
    d.wait(0.4)
    d.zoom(".modal:has(#trashList)", 1.35, 700, pad=20)
    d.wait(0.7)
    d.unzoom(400)
    d.click(".trash-row [data-restore]")
    page.wait_for_selector(row)
    d.wait(0.5)
    d.wait_voice()
    close_modal(d)

    # Back up and restore
    d.say("safe4")
    d.click("#settingsBtn")
    page.wait_for_selector("#sBackup", state="attached")
    page.wait_for_timeout(900)
    d.click("details.advanced:not(#briefingField) > summary")  # Advanced, not Video briefings
    d.wait(0.3)
    d.reveal("#backupField", "center", 0.5)
    d.zoom("#backupField", 1.5, 700, pad=30)
    d.click("#sBackup", 600)
    page.wait_for_selector('.toast:has-text("Backup saved")', timeout=30000)
    d.wait(0.5)
    d.unzoom(400)
    zipfile = backup_zip()
    page.once("filechooser", lambda fc: fc.set_files(str(zipfile)))
    d.click("#sRestore", 600)
    page.wait_for_selector(".modal.backup-restore", timeout=30000)
    d.wait(0.5)
    d.zoom(".modal.backup-restore", 1.25, 800, pad=20)
    d.wait(0.8)
    d.wait_voice()
    d.unzoom(500)
    d.click('.modal.backup-restore .modal-foot button:has-text("Cancel")')
    d.wait(0.3)
    close_modal(d)


def prompts(d):
    page = d.page
    chapter_card(d, "prompts")
    go(d, "prompts")
    d.say("prompts1")
    d.zoom(".page-inner", 1.2, 800, pad=10)
    sections = page.locator("[data-lab-section]")
    for i in range(min(3, sections.count())):
        d.click(sections.nth(i), 500)
        d.wait(0.5)
    d.unzoom(500)
    d.hover("[data-qp-new]", 600)
    d.wait_voice()
    go(d, "recipes")
    d.say("prompts2")
    d.zoom(".tabs", 1.5, 800, pad=40)
    for tab in ["Project plans", "Quality engineering", "Security", "Data"]:
        if d.exists(f'[data-tab="{tab}"]'):
            d.click(f'[data-tab="{tab}"]', 450)
            d.wait(0.4)
    d.click('[data-tab="Project plans"]', 450)
    d.unzoom(500)
    d.click('.recipe-grid [data-recipe="plan-health-check"]')
    d.wait(0.8)
    d.zoom(".modal", 1.3, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)
    d.say("prompts3")
    d.click('.modal-foot button:has-text("Repeat")')
    page.wait_for_selector("#scheduleKind")
    d.wait(0.4)
    d.hover("#scheduleKind", 500)
    page.select_option("#scheduleKind", "weekly")
    d.log("click")
    d.wait(0.4)
    d.zoom(".modal:has(#scheduleKind)", 1.4, 800, pad=20)
    d.hover('#scheduleDays label:has-text("Mon")', 600)
    d.wait(0.6)
    d.unzoom(500)
    d.click('.modal-foot button:has-text("Save schedule")')
    d.wait(0.7)
    d.click('[data-tab="Scheduled"]')
    d.wait(0.5)
    d.zoom(".schedule-list", 1.5, 800, pad=60)
    d.wait_voice()
    d.unzoom(600)

    # Video briefings: the guided task, the deck's file card, the player, and its Settings
    d.click('[data-tab="Project plans"]', 450)
    d.wait(0.4)
    d.say("brief1")
    d.click('.recipe-grid [data-recipe="video-briefing"]')
    page.wait_for_selector('.modal [data-file-select="plan"] option[selected]', state="attached", timeout=30000)
    d.wait(0.6)
    d.zoom(".modal", 1.25, 800, pad=20)
    d.wait(1.0)
    d.unzoom(500)
    restore_outputs("briefing", CRM / "Briefings")  # a replayed answer brings back only the deck
    before = d.replies()
    d.click(".modal-foot .btn.grad")
    d.wait_reply(before)
    save_outputs("briefing", CRM / "Briefings")
    d.stamp("Make a video briefing")
    page.wait_for_selector(".msg.assistant:last-child .briefing-card [data-briefing-play]", timeout=30000)
    d.reveal(".msg.assistant:last-child .briefing-card", "center", 0.7)
    d.zoom(".msg.assistant:last-child .file-cards", 1.6, 800, pad=40)
    d.wait_voice()
    d.unzoom(500)
    d.say("brief2")
    d.click(".msg.assistant:last-child [data-briefing-play]")
    page.wait_for_selector(".briefing-slide", timeout=30000)
    d.mark("briefing", "start")
    d.wait(1.2)
    for _ in range(2):
        d.click('[data-brief="next"]', 500)
        d.wait(1.3)
    d.mark("briefing", "end")
    d.click('[data-brief="sources"]', 500)
    page.wait_for_selector(".briefing-sources:not([hidden])")
    d.wait(0.4)
    d.zoom(".briefing-stage", 1.2, 800, pad=10)
    d.wait(1.4)
    d.unzoom(500)
    page.go_back()  # back to the chat with the deck's file card
    page.wait_for_selector(".msg.assistant:last-child [data-briefing-video]", timeout=30000)
    d.reveal(".msg.assistant:last-child .briefing-card", "center", 0.5)
    d.hover(".msg.assistant:last-child [data-briefing-video]", 600)
    d.wait_voice()
    d.say("brief3")
    d.click("#settingsBtn")
    page.wait_for_selector("#briefingField > summary")
    page.wait_for_timeout(900)
    d.reveal("#briefingField", "center", 0.5)
    d.click("#briefingField > summary", 500)
    page.wait_for_selector("#sSayAdd")
    d.wait(0.5)
    d.reveal("#briefingField", "center", 0.5)
    d.zoom("#briefingField", 1.4, 800, pad=20)
    d.hover("#sVoice", 500)
    d.wait(0.4)
    d.click("#sSayAdd", 500)  # focuses the new row's written word
    d.type("SaaS", 0.08)
    d.key("Tab")
    d.type("sass", 0.08)
    d.wait_voice()
    d.unzoom(500)
    d.click("#briefingField > summary", 400)  # closed again, so Settings opens as before later in the film
    close_modal(d)


def lifecycle(d):
    """The AIDLC sample, the six workflows, Draft it, then CR-0142 started from a chat, on autopilot to its gate."""
    page = d.page
    chapter_card(d, "lifecycle", persist=True)
    # Under the card: "Draft it" sends the list of this install's agents, so the agent built earlier would make it a
    # request the recording doesn't have. Nothing later shows that agent.
    for a in api("GET", "/api/assistants"):
        if not a.get("builtin") and not a.get("shared"):
            api("DELETE", f"/api/assistants/{a['id']}")
    d.uncard(700)
    go(d, "samples")
    d.say("life1")
    d.click('[data-install-demo="aidlc"]')
    page.wait_for_selector(".demo-banner")
    wt.prepare_change_request(AIDLC)  # the change request, its requirements (and a workflow this film doesn't open)
    seed_quiz()  # for "New to a program"
    prepare_map()  # for "See how it all connects" (its first check, before the photo rule's change)
    d.wait(0.8)
    d.zoom(".demo-banner", 1.45, 800, pad=30)
    d.wait_voice()
    d.unzoom(500)

    go(d, "runs")
    page.wait_for_selector('[data-edit-pipeline="aidlc"]')
    d.say("life2")
    for name in ("Requirements to stories", "Change request triage", "Release readiness", "Architecture review to decisions", "Source to target", "Change impact to training"):
        d.hover(f".workflow-card:has-text('{name}')", 450)
        d.wait(0.35)
    d.hover('[data-copy-pipeline="aidlc"]', 500)
    d.wait_voice()

    # Draft it
    d.say("wf1")
    d.click("[data-new-pipeline]")
    page.wait_for_selector("#pipelineDescribe")
    d.wait(0.3)
    wt.zoom_left(d, ".pipeline-draft", 1.35, 700, pad=20)
    d.click("#pipelineDescribe", 500)
    d.type(DESCRIBE, 0.012)
    d.wait(0.3)
    d.unzoom(500)
    d.mark("draft", "start")
    d.click("[data-draft-pipeline]")
    page.wait_for_function("() => { const b = document.querySelector('[data-draft-pipeline]'); return b && !b.disabled; }", timeout=180000, polling=200)
    page.wait_for_selector(".pipeline-stage[data-stage-index='1']", timeout=30000)
    d.wait(0.6)
    d.zoom("#pipelineFlow", 1.3, 800, pad=10)
    d.mark("draft", "end")
    d.wait_voice()
    d.unzoom(500)
    first = ".pipeline-stage[data-stage-index='0']"
    d.reveal(first, "start", 0.7)
    d.say("wf2")
    d.zoom(f"{first} .pipeline-stage-body", 1.3, 800, pad=20)
    d.wait(1.2)
    d.unzoom(500)
    d.click(f"{first} [data-more-label]")
    d.wait(0.5)
    d.reveal(f"{first} [data-more]", "center", 0.6)
    d.zoom(f"{first} [data-more]", 1.25, 800, pad=10)
    d.wait_voice()
    d.unzoom(500)
    d.click('.modal-foot button:has-text("Cancel")')
    page.wait_for_selector(".modal", state="detached", timeout=10000)
    d.wait(0.3)

    # Start CR-0142's triage from a chat, on autopilot (the recorded request)
    d.click("#newChatBtn")
    d.wait(0.5)
    d.say("life4")
    d.click("#input", 500)
    d.type(wt.CHAT, 0.016)
    before = d.replies()
    d.key("Enter")
    d.wait_reply(before, 600)
    page.wait_for_selector(".approval-card [data-ap-apply]", timeout=60000)
    d.reveal(".approval-card", "center", 0.7)
    d.zoom(".approval-card", 1.45, 800, pad=30)
    d.hover(".approval-card [data-ap-apply]", 600)
    d.wait_voice()
    d.unzoom(500)
    d.click(".approval-card [data-ap-apply]")
    page.locator('.approval-card a:has-text("Open the run")').wait_for(timeout=30000)
    d.wait(0.5)
    d.click('.approval-card a:has-text("Open the run")')
    page.wait_for_selector(".flow-node[data-stage]")
    rid = wt.run_id(page)
    d.wait(0.5)
    d.say("life5")
    d.zoom(".run-autopilot", 1.5, 800, pad=30)
    d.wait(0.8)
    d.unzoom(500)
    d.zoom(".flow-diagram", 1.3, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)
    d.wait_for(lambda: wt.settled(rid, "assess", ("review", "rework")), 1500)
    if wt.stage_of(rid, "assess")["status"] != "review":
        raise RuntimeError(f"Assess the change didn't reach review: {wt.stage_of(rid, 'assess')}")
    d.stamp("Assess the change request")
    page.evaluate(mv.RERENDER_RUN)
    page.wait_for_selector("[data-decision]")
    d.wait(0.5)
    d.say("life6")
    d.reveal(".run-decision", "center", 0.6)  # shown, not enlarged: the decision is the agent's, not the film's point
    d.hover(".run-decision", 600)
    d.wait(1.2)
    d.reveal(".run-facts", "center", 0.7)
    d.hover(".run-facts", 600)
    d.wait_voice()
    d.say("life7")
    d.reveal("[data-decision]", "center", 0.6)
    run_click(d, '[data-run-action="approve"]')
    d.wait_for(lambda: wt.stage_of(rid, "arch")["status"] in ("running", "review"), 120)
    page.evaluate(mv.RERENDER_RUN)
    page.wait_for_selector('.page-inner p:has-text("Approved by")', timeout=30000)
    d.reveal(wt.tag(d, '.page-inner p:has-text("Approved by")', "approved"), "center", 0.6)
    d.wait(1.2)
    d.js("() => window.scrollTo({ top: 0, behavior: 'smooth' })")
    d.zoom(".flow-diagram", 1.3, 700, pad=20)
    d.wait(0.8)
    d.unzoom(500)
    run_click(d, '[data-run-tab="history"]')
    page.wait_for_selector(".run-history")
    d.wait(0.5)
    d.zoom(".run-history", 1.25, 800, pad=10)
    d.wait_voice()
    d.unzoom(500)
    run_click(d, '[data-run-tab="stages"]')
    d.wait(0.3)
    return rid


def onboarding(d):
    """New here? on the lifecycle sample: the Home card, a business analyst's reading path, a quiz, the ten-minute
    version made by the Program guide, the terms and who to ask."""
    page = d.page
    chapter_card(d, "onboarding")
    d.click("#newChatBtn")
    page.wait_for_selector(".greeting")
    page.wait_for_selector(".ob-home-card", timeout=30000)
    d.wait(0.4)
    d.say("ob1")
    d.reveal(".ob-home-card", "center", 0.5)
    d.zoom(".ob-home-card", 1.6, 800, pad=30)
    d.wait(1.0)
    d.unzoom(500)
    d.click('.ob-home-card [data-go="onboarding"]')
    page.wait_for_selector("#obRole")
    d.wait(0.6)
    d.hover("#obRole", 500)
    page.select_option("#obRole", label=ROLE)
    d.log("click")
    page.wait_for_selector(".ob-step")
    d.wait(0.6)
    d.zoom(".ob-steps", 1.2, 800, pad=10)
    d.wait(1.2)
    d.unzoom(500)
    d.click('.ob-step[data-step="pid"] input[data-ob-done]', 600)
    page.wait_for_selector('.ob-step.done[data-step="pid"]')
    d.wait(0.4)
    d.reveal(".ob-progress", "center", 0.5)
    d.zoom(".ob-progress", 1.8, 700, pad=30)
    d.wait_voice()
    d.unzoom(500)

    d.say("ob2")
    quiz = '.ob-step[data-step="wow"] [data-ob-quiz]'
    d.reveal(quiz, "center", 0.6)
    d.click(quiz, 600)
    page.wait_for_selector(".ob-quiz [data-ob-choice]")
    d.wait(0.6)
    d.reveal(".ob-quiz", "center", 0.5)
    d.click('.ob-quiz [data-ob-choice="1"]', 600)  # a wrong answer: the document's sentence
    page.wait_for_selector(".ob-quiz .ob-quote")
    d.wait(0.4)
    d.zoom(".ob-quiz", 1.4, 800, pad=20)
    d.wait(1.6)
    d.unzoom(500)
    d.click(".ob-quiz [data-ob-next]", 500)
    page.wait_for_selector('.ob-quiz:has-text("Question 2 of")')
    d.wait(0.6)
    d.click('.ob-quiz [data-ob-choice="0"]', 600)
    page.wait_for_selector(".ob-quiz .ob-right")
    d.wait(0.5)
    d.zoom(".ob-quiz", 1.4, 700, pad=20)
    d.wait_voice()
    d.unzoom(500)
    d.click(".ob-quiz [data-ob-quiz-close]", 500)
    d.wait(0.3)

    d.say("ob3")
    d.reveal(".ob-page .tabs", "start", 0.5)
    d.click('[data-ob-tab="pack"]', 500)
    page.wait_for_selector("[data-ob-make-pack]")
    d.wait(0.5)
    d.click("[data-ob-make-pack]", 600)
    page.wait_for_function("() => location.hash.includes('c/')", timeout=30000)
    d.wait_reply(0)
    save_outputs("pack", AIDLC / "Onboarding")
    restore_outputs("pack", AIDLC / "Onboarding")  # a replayed answer brings back only the file it names
    d.stamp("Make the ten-minute version")
    hold_answer(d, 2.0)
    d.click("#newChatBtn")
    page.wait_for_selector('.ob-section-links [data-go="onboarding"]')
    d.click('.ob-section-links [data-go="onboarding"]', 500)
    page.wait_for_selector("#obRole")
    if not d.exists('[data-ob-tab="pack"].active'):
        d.click('[data-ob-tab="pack"]', 500)
    page.wait_for_selector(".ob-pack .ob-sec", timeout=30000)
    d.wait(0.6)
    d.zoom(".ob-pack", 1.2, 800, pad=10)
    d.wait(1.4)
    d.unzoom(500)
    d.hover("[data-ob-make-video]", 600)
    d.wait_voice()

    d.say("ob4")
    d.click('[data-ob-tab="terms"]', 500)
    page.wait_for_selector(".ob-terms, .ob-conflicts", timeout=30000)
    d.wait(0.6)
    d.zoom(".ob-conflicts" if d.exists(".ob-conflicts") else ".ob-terms", 1.3, 800, pad=20)
    d.wait(1.4)
    d.unzoom(500)
    d.click('[data-ob-tab="people"]', 500)
    page.wait_for_selector("#obPeopleQ")
    d.click("#obPeopleQ", 500)
    d.type(ASK_WHO, 0.08)
    d.click("[data-ob-people-find]", 500)
    page.wait_for_selector(".ob-person, #obBody .ob-none", timeout=30000)
    d.wait(0.6)
    d.zoom("#obBody", 1.25, 800, pad=10)
    d.wait_voice()
    d.unzoom(500)


def program_map(d):
    """The lifecycle sample's program map: the counts, a requirement's links, a look-up with what depends on it and the
    gaps; then the photo rule's change as Possibly out of date, Still correct, and a drafted update applied."""
    page = d.page
    chapter_card(d, "map")
    go(d, "map")
    page.wait_for_selector(".map-count", timeout=60000)
    page.wait_for_selector(".map-chip", timeout=60000)
    d.wait(0.5)
    d.say("map1")
    d.zoom(".map-counts", 1.5, 800, pad=30)
    d.wait(1.2)
    d.unzoom(500)
    chip = '.map-chip[data-map-id="BR-004"]'
    d.reveal(chip, "center", 0.8)
    d.mark("map", "start")
    d.hover(chip, 700)
    page.wait_for_selector(".map-columns.hovering")
    d.wait(1.6)
    d.hover('.map-chip[data-map-id="FD-012"]', 700)
    d.wait(1.2)
    d.mark("map", "end")
    d.hover("#mapSearch", 600)  # off the columns: the lines clear
    d.wait_voice()

    d.say("map2")
    d.reveal("#mapSearch", "center", 0.5)
    d.click("#mapSearch", 500)
    d.type("BR-004", 0.09)
    d.key("Enter")
    page.wait_for_selector(".map-card .map-def", timeout=30000)
    d.wait(0.5)
    d.reveal(".map-card", "center", 0.6)
    d.zoom(".map-card", 1.4, 800, pad=20)
    d.wait(1.0)
    d.unzoom(500)
    d.click(".map-card [data-map-ripple]", 500)
    page.wait_for_selector(".map-ripple-item", timeout=30000)
    d.wait(0.5)
    d.reveal(".map-ripple", "center", 0.6)
    d.zoom(".map-ripple", 1.3, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)

    d.say("map3")
    d.click('[data-map-tab="gaps"]', 500)
    page.wait_for_selector(".map-gaps h3")
    d.wait(0.5)
    d.zoom(".map-gaps", 1.25, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)

    # Possibly out of date: the photo rule changed after the map's first check (prepare_map)
    d.say("stale1")
    page.wait_for_selector("#mapBadge:not([hidden])", timeout=30000)
    d.zoom('.rail-item[data-nav="map"]', 2.4, 700, pad=30)
    d.wait(0.8)
    d.unzoom(400)
    d.click('[data-map-tab="stale"]', 500)
    group = '.map-stale-group[data-stale-source="BR-004"]'
    page.wait_for_selector(group, timeout=30000)
    d.wait(0.5)
    d.zoom(group, 1.2, 800, pad=20)
    d.wait(1.0)
    d.unzoom(400)
    d.click(f"{group} [data-stale-diff]", 500)
    page.wait_for_selector(f"{group} .map-stale-diff")
    d.wait(0.4)
    d.reveal(f"{group} .map-stale-diff", "center", 0.6)
    d.zoom(f"{group} .map-stale-diff", 1.4, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)

    d.say("stale2")
    ok = f'{group} li[data-stale-item="{STILL_CORRECT}"]'
    d.reveal(ok, "center", 0.6)
    d.click(f"{ok} [data-stale-ok]", 600)
    page.wait_for_selector(ok, state="detached", timeout=30000)
    d.wait(0.6)
    item = f'{group} li[data-stale-item="{ICD_ID}"]'
    d.reveal(item, "center", 0.6)
    d.hover(f"{item} .map-stale-what", 500)
    d.click(f"{item} [data-stale-draft]", 600)
    page.wait_for_function("() => location.hash.includes('c/')", timeout=30000)
    d.wait_reply(0)
    page.wait_for_selector(".msg.assistant:last-child .approval-card [data-ap-apply]", timeout=60000)
    d.stamp("BR-004 changed in")
    d.reveal(".msg.assistant:last-child .approval-card", "center", 0.7)
    d.zoom(".msg.assistant:last-child .approval-card", 1.2, 800, pad=30)
    d.wait(1.4)
    d.unzoom(500)
    d.reveal(".msg.assistant:last-child [data-ap-apply]", "center", 0.6)
    d.click(".msg.assistant:last-child [data-ap-apply]", 600)
    page.wait_for_selector(".msg.assistant:last-child .approval-card .ap-result", timeout=30000)
    d.reveal(".msg.assistant:last-child .approval-card .ap-result", "center", 0.6)
    d.wait(1.0)
    d.wait_voice()


def connectors(d, log=None):
    page = d.page
    chapter_card(d, "connectors")
    d.click("#settingsBtn")
    page.wait_for_selector("#teamField")
    page.wait_for_timeout(900)
    d.click("#sAdo")
    page.wait_for_selector("#adoOrg")
    d.wait(0.4)
    d.zoom(".modal", 1.3, 800, pad=20)
    d.say("conn1")
    d.click("#adoOrg", 500)
    d.type("https://dev.azure.com/contoso", 0.03)
    if d.exists('#adoAuth [data-v="pat"]:not([disabled])') and not d.exists("#adoPatRemove"):
        d.click('#adoAuth [data-v="pat"]', 500)
        d.click("#adoPatInput", 500)
        d.type("filmdemotoken0000000000000000000000000000000000", 0.008)  # the stand-in accepts anything
        d.click("#adoPatSave", 500)
        d.wait(0.7)
    if not d.exists("#adoProject"):
        d.click("#adoCheck", 500)
    page.wait_for_selector("#adoProject", timeout=30000)
    d.hover("#adoProject", 500)
    page.select_option("#adoProject", "Permit Renewal")
    d.log("click")
    page.wait_for_selector("#adoTeam", timeout=30000)
    d.hover("#adoTeam", 500)
    page.select_option("#adoTeam", "Permit Renewal Team")
    d.log("click")
    d.click('#adoWikis input[value="Permit-Renewal.wiki"]', 500)
    d.wait_voice()
    d.unzoom(500)
    d.click('.modal-foot button:has-text("Save")')
    d.wait(0.7)

    d.click("#newChatBtn")
    d.wait(0.7)
    d.say("conn2")
    d.click("#assistantPill")
    d.wait(0.5)
    d.type("backlog")
    d.wait(0.5)
    d.click('.menu-item:has-text("Backlog Helper")')
    d.wait(0.7)
    d.click('[data-qp="starter:backlog-helper:0"]', 600)  # "How is the current sprint going?"
    before = d.replies()
    d.click("#sendBtn")
    d.wait_reply(before)
    d.wait_voice()
    hold_answer(d, 2.5)

    d.click("#accessPill")
    d.wait(0.5)
    d.click('.menu-item:has-text("Create & edit files")')
    d.wait(0.5)
    d.click("#input", 500)
    d.say("conn3")
    d.type(ADO_STORY, 0.016)
    before = d.replies()
    d.key("Enter")
    d.wait_reply(before)
    page.wait_for_selector(".msg.assistant:last-child .approval-card [data-ap-apply]", timeout=60000)
    d.reveal(".msg.assistant:last-child .approval-card", "center", 0.7)
    d.mark("approval", "start")
    d.zoom(".msg.assistant:last-child .approval-card", 1.2, 800, pad=30)
    d.wait(1.0)
    d.unzoom(500)
    d.reveal(".msg.assistant:last-child [data-ap-apply]", "center", 0.7)  # a tall card puts Apply under the message box
    d.click(".msg.assistant:last-child [data-ap-apply]", 700)
    page.wait_for_selector(".msg.assistant:last-child .approval-card .ap-result", timeout=30000)
    d.reveal(".msg.assistant:last-child .approval-card .ap-result", "center", 0.6)
    d.wait(1.0)
    d.mark("approval", "end")
    d.wait_voice()

    # Off camera, between two clicks: Lumen starts again without the replay (which reports every engine as installed)
    # and without GitHub Copilot in view, so Settings shows its real "isn't set up yet" help. Nothing after this asks
    # the AI engine anything until the "Always up to date" restart brings the replay back.
    restart_without_replay(log)
    page.reload()
    page.wait_for_selector(".msg.assistant:last-child .approval-card .ap-result", timeout=30000)
    d.reveal(".msg.assistant:last-child .approval-card .ap-result", "center", 0.3)
    d.click("#settingsBtn")
    page.wait_for_selector("#teamField")
    page.wait_for_timeout(900)
    d.reveal("#connectionsField", "center", 0.7)
    d.zoom("#connectionsField", 1.5, 800, pad=30)
    d.say("conn4")
    d.hover("#sWorkiq", 600)
    d.wait_voice()
    d.unzoom(500)
    d.reveal("#sWeb", "center", 0.6)
    d.say("web1")
    d.zoom("#sWeb", 1.6, 700, pad=40)
    d.hover("#sWeb", 600)
    d.wait_voice()
    d.unzoom(500)
    page.wait_for_selector("[data-engine-how] > summary", timeout=30000)  # GitHub Copilot "isn't set up yet"
    d.reveal("#engineField", "center", 0.7)
    d.say("eng1")
    d.zoom("#engineField", 1.4, 800, pad=20)
    d.wait(1.2)
    d.click("[data-engine-how] > summary", 600)
    d.wait(0.5)
    d.unzoom(400)
    d.reveal("[data-engine-how]", "center", 0.6)
    d.zoom("[data-engine-how]", 1.4, 800, pad=20)
    d.hover("[data-copy-steps]", 700)
    d.wait_voice()
    d.unzoom(500)
    d.reveal("#sWelcome", "center", 0.7)
    d.say("eng2")
    d.click("#sWelcome", 600)
    d.wait(1.0)
    d.zoom(".modal-backdrop:last-child .modal", 1.2, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)
    d.key("Escape")
    d.wait(0.5)
    close_modal(d)


def export(d, rid):
    page = d.page
    chapter_card(d, "export")
    d.say("find3")
    d.click("#searchInput", 600)
    d.type(SEARCH, 0.09)
    page.wait_for_selector("#convList .msg-hit", timeout=15000)
    d.wait(0.5)
    d.zoom("#convList", 1.6, 800, pad=20)
    d.wait(1.2)
    d.unzoom(500)
    d.click("#convList .msg-hit")
    page.wait_for_selector(".msg.assistant .msg-actions")
    d.wait(1.6)
    d.wait_voice()
    clear_search(d, "#searchInput")

    d.say("export1")
    d.reveal(".msg.assistant:last-child .msg-actions", "center", 0.7)
    d.click(".msg.assistant:last-child [data-save-as]", 600)
    d.wait(0.4)
    d.zoom(".menu", 1.5, 600, pad=30)
    d.wait(0.5)
    d.unzoom(400)
    d.click('.menu-item:has-text("Word document")', 500)
    page.wait_for_selector(".msg.assistant:last-child .file-card", timeout=30000)
    d.reveal(".msg.assistant:last-child .file-cards", "center", 0.7)
    d.mark("export", "start")
    d.zoom(".msg.assistant:last-child .file-cards", 1.8, 800, pad=40)
    d.wait_voice()
    d.unzoom(500)

    go(d, "assistants")
    d.say("export2")
    d.click('[data-assistant-menu="requirements-coach"]')
    d.wait(0.4)
    d.click('.menu-item:has-text("Export to Microsoft 365 Copilot")')
    page.wait_for_selector(".modal .option-cards", timeout=30000)
    d.wait(0.5)
    d.zoom(".modal", 1.3, 800, pad=20)
    d.wait(0.8)
    d.unzoom(500)
    d.mark("export", "end")
    d.click('.modal-foot button:has-text("Done")')
    d.click('[data-assistant-menu="traceability-analyst"]')
    d.wait(0.4)
    d.click('.menu-item:has-text("Use in VS Code")')
    page.wait_for_selector('.modal-foot button:has-text("Done")', timeout=30000)
    d.wait(0.5)
    d.zoom(".modal", 1.35, 800, pad=30)
    d.wait(0.8)
    d.unzoom(500)
    d.click('.modal-foot button:has-text("Done")')
    d.hover("[data-export-engineering]", 500)
    d.wait(0.4)
    go(d, "prompts")
    d.hover("[data-export-quick]", 500)
    d.wait_voice()

    go(d, "runs")
    d.click(f'[data-run="{rid}"]')
    page.wait_for_selector("[data-run-record]")
    d.wait(0.4)
    d.say("export3")
    d.click("[data-run-record]")
    page.wait_for_selector(".modal")
    d.wait(0.6)
    d.zoom(".modal", 1.3, 700, pad=20)
    d.wait(0.6)
    d.unzoom(400)
    wt.close_modal(d)
    d.hover("[data-run-gate-pack]", 600)  # enabled once a run is finished; this one still waits at its review
    d.wait_voice()


def updates(d, log=None):
    page = d.page
    d.click("#newChatBtn")  # the reload below opens at the home screen
    chapter_card(d, "updates", persist=True)
    d.wait(0.5)
    d.say("up1")
    restart_as_updated(log)
    d.uncard(600)
    page.reload()  # the note shows for 6 seconds from the moment the page loads
    page.wait_for_selector(".greeting", timeout=30000)
    page.wait_for_selector('.toast:has-text("built-in")', timeout=30000)
    d.zoom("#toasts", 1.7, 600, pad=30)
    d.wait(1.2)
    d.wait_voice()
    d.unzoom(500)
    d.say("up2")
    d.hover("#convList", 700)
    d.wait(0.6)
    d.wait_voice()

    go(d, "assistants")
    agent_tab(d, "All")
    d.click("#agentSearch", 500)
    d.type("requirements coach", 0.05)
    page.wait_for_selector("[data-builtin-update]")
    d.wait(0.5)
    d.say("up3")
    d.zoom(".page-inner", 1.35, 700, pad=10)
    d.wait(0.6)
    d.unzoom(500)
    d.click("[data-builtin-update]")
    page.wait_for_selector(".modal.builtin-update")
    d.wait(0.5)
    d.zoom(".modal.builtin-update", 1.25, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)
    d.click('.modal.builtin-update .modal-foot button:has-text("Keep mine")')
    d.wait(0.6)
    clear_search(d, "#agentSearch")


def insights(d):
    page = d.page
    chapter_card(d, "insights")
    go(d, "insights")
    page.wait_for_selector("#insightsBody table, #insightsBody .insights-empty", timeout=30000)
    d.wait(0.4)
    d.zoom("#insightsBody", 1.3, 900, pad=20)
    d.say("ins1")
    d.wait(1.4)
    d.unzoom(500)
    if d.exists('#insightsBody .section-label'):
        label = wt.tag(d, '#insightsBody .section-label >> nth=-1', "last-label")
        d.reveal(label, "start", 0.8)
    d.wait_voice()
    d.click("#newChatBtn")
    d.wait(0.5)
    d.click("#assistantPill")
    d.wait(0.4)
    d.type("Lumen")
    d.key("Enter")
    d.wait(0.5)
    d.say("ask1")
    d.click("#input", 500)
    d.type(ASK_LUMEN, 0.03)
    before = d.replies()
    d.key("Enter")
    d.wait_reply(before)
    d.wait_voice()
    hold_answer(d, 3.0)


def close(d):
    page = d.page
    d.third(None)
    d.chapter(CHAPTERS["close"])
    page.evaluate("Film.hideCursor(true)")
    d.card('<div class="kicker rise">Always in a person\'s hands</div><h1 class="rise" style="animation-delay:.15s;font-size:68px">Agents <em>propose</em>. Lumen <em>counts</em>. People <em>decide</em>.</h1>'
           '<div class="pills rise" style="animation-delay:.5s"><span>✅ Gates wait for a person</span><span>💬 Chat only proposes</span><span>🧮 Facts counted in code</span>'
           '<span>📜 Every action recorded</span><span>🔷 Nothing written to Azure DevOps until you apply</span><span>📝 Drafted updates wait for Apply</span>'
           '<span>🔢 Every number a briefing speaks is checked</span><span>↩️ Undo what a reply changed</span></div>')
    d.say("close")
    d.wait_voice(0.3)
    d.card(f'<div class="logo rise">{LOGO}</div><h1 class="rise" style="animation-delay:.2s"><em>Lumen</em></h1>'
           f'<p class="rise" style="animation-delay:.4s">The power of AI agents, made friendly for everyone on the team.</p>'
           f'<div class="pills rise" style="animation-delay:.7s"><span>🔎 Find with Ctrl K</span><span>🛠️ Agents, built in or your own</span>'
           f'<span>👥 Team library</span><span>🧩 Skills for Excel, Project, Word &amp; PowerPoint</span><span>📦 Sample projects</span>'
           f'<span>🛟 Undo, deleted chats &amp; backup</span><span>💡 Prompts &amp; guided tasks</span><span>🎬 Video briefings</span><span>🧬 Lifecycle workflows</span>'
           f'<span>🗺️ Program map</span><span>🧭 New here? onboarding</span>'
           f'<span>🔷 Azure DevOps · Microsoft 365</span><span>🔌 Claude · Copilot</span><span>📤 Exports to Word, VS Code &amp; M365 Copilot</span></div>'
           f'<p class="rise" style="animation-delay:1s;font-size:24px">Try it yourself in your browser, nothing to install · dtomyn.github.io/CLIChat</p>')
    d.say("end")
    d.wait_voice(1.6)


def run_film(d, log=None):
    """Film every chapter in order; returns the CR-0142 triage run's id."""
    why(d)
    home(d)
    agents(d)
    build(d)
    samples(d)
    skills(d)
    safety(d)
    prompts(d)
    rid = lifecycle(d)
    onboarding(d)  # before the map: its drafted update adds an "(updated)" copy of the interface document
    program_map(d)
    connectors(d, log)
    export(d, rid)
    updates(d, log)
    insights(d)
    close(d)
    if d.chapters_at:
        print(f"WARNING chapter never started: {d.chapters_at}", flush=True)
    return rid


# ------------------------------------------------------------------ storyboard
def write_storyboard():
    point_pipeline_here()
    lengths = mv.make_voice()
    t, rows, chapter_len = 0.0, [], {}
    for i, (chapter, visual, keys) in enumerate(SCENES, 1):
        dur = sum(lengths.get(k, 0) for k in keys)
        chapter_len[chapter] = chapter_len.get(chapter, 0) + dur
        rows.append(f'<section class="scene"><div class="meta"><span class="no">{i}</span><span class="ch">{html.escape(chapter)}</span>'
                    f'<span class="tm">narration {int(t // 60)}:{int(t % 60):02d} · {dur:.0f}s</span></div><div class="grid"><div class="vis"><p class="what">{html.escape(visual)}</p></div>'
                    f'<div class="vo">{"".join(f"<p><b>{k}</b> {html.escape(LINES[k])}</p>" for k in keys)}</div></div></section>')
        t += dur
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lumen overview (explainer v7): storyboard</title><style>
:root {{ --bg:#0e0b1d; --card:#17132c; --ink:#ece9f7; --mut:rgba(236,233,247,.66); --acc:#ffb08f; --vio:#b8a6ff; }}
body {{ margin:0; background:var(--bg); color:var(--ink); font:16px/1.55 'Segoe UI',system-ui,sans-serif; }}
main {{ max-width:1180px; margin:0 auto; padding:40px 24px 80px; }}
h1 {{ font:500 40px/1.15 Georgia,serif; margin:0 0 6px; }} h1 em {{ font-style:normal; color:var(--acc); }}
h2 {{ font:500 28px/1.2 Georgia,serif; margin:40px 0 16px; }} h2 .len {{ font:400 14px 'Segoe UI'; color:var(--mut); margin-left:10px; }}
.sub {{ color:var(--mut); margin:0 0 22px; }} .facts {{ display:flex; flex-wrap:wrap; gap:10px; margin-bottom:10px; }}
.facts span {{ background:var(--card); border:1px solid rgba(255,255,255,.12); border-radius:999px; padding:6px 14px; font-size:14px; }}
.scene {{ background:var(--card); border:1px solid rgba(255,255,255,.1); border-radius:16px; padding:16px 20px; margin:0 0 14px; }}
.meta {{ display:flex; gap:12px; align-items:center; margin-bottom:8px; }} .no {{ background:var(--acc); color:#1a1030; font-weight:700; border-radius:50%; width:28px; height:28px; display:grid; place-items:center; }}
.ch {{ font-weight:600; letter-spacing:.06em; text-transform:uppercase; font-size:13px; color:var(--acc); }} .tm {{ margin-left:auto; color:var(--mut); font-size:13px; }}
.grid {{ display:grid; grid-template-columns: 1fr 1.2fr; gap:22px; }} @media (max-width:900px) {{ .grid {{ grid-template-columns:1fr; }} }}
.what {{ margin:0; color:var(--mut); font-size:15px; }} .vo p {{ margin:0 0 8px; }} .vo b {{ color:var(--vio); font:600 12px Consolas,monospace; margin-right:6px; }}
</style></head><body><main>
<h1>Lumen <em>overview</em></h1>
<p class="sub">Storyboard for the main explainer, v7: what Lumen can do, one chapter per capability, with each update's features woven into the chapter where they belong · audience: BAs, PMs and delivery leads · real app, throw-away data · every AI answer is a recorded Claude Code answer (from the v5 and "What's new" films, plus three recorded for v7), replayed · generated by film/make_overview.py --storyboard</p>
<div class="facts"><span>Viewer: "you", name on screen Alex</span><span>Samples: Contoso CRM Migration, Online Permit Renewal (demo)</span><span>Team library: shared by Priya (fictional)</span>
<span>Azure DevOps: offline stand-in</span><span>New since v5: Find · search in chats · categories · background replies · team library · undo file changes · deleted chats · backup · Draft it · web switch · engine help · welcome again · self-updating built-ins</span>
<span>New since v6: program map · Possibly out of date and Draft an update · video briefings and their Settings · New here? (reading path, quiz, ten-minute version, terms, who to ask) · Program guide agent</span>
<span>Left out: long-chat memory, attach errors, schedule editing, page fonts (in the closing pills only where they matter)</span></div>
<h2>Lumen overview <span class="len">{NAME}.mp4 · narration {int(t // 60)} min {int(t % 60)} s · target 14 to 16 min on screen</span></h2>
{"".join(rows)}
</main></body></html>"""
    out = mv.OUT / f"{NAME}-storyboard.html"
    mv.OUT.mkdir(parents=True, exist_ok=True)
    out.write_text(page, encoding="utf-8")
    return out, t, chapter_len


# ------------------------------------------------------------------ main
def point_pipeline_here():
    """Aim make_video's shared pipeline at this film's files. Only main() calls it, so importing this module changes nothing."""
    mv.LINES, mv.NAME, mv.VO, mv.WORK, mv.REC, mv.WORKSPACE = LINES, NAME, VO, WORK, REC, WORKSPACE
    mv.SEEDS, mv.RERECORD, mv.COLD_TITLE = SEEDS, RERECORD, COLD_TITLE
    WORK.mkdir(parents=True, exist_ok=True)


def misses(log):
    text = log.read_text(encoding="utf-8", errors="replace") if log.exists() else ""
    return [line for line in text.splitlines() if "[replay] no recording" in line]


def main():
    global MODE
    ap = argparse.ArgumentParser()
    ap.add_argument("--record", action="store_true")
    ap.add_argument("--resume", action="store_true", help="with --record: keep what is recorded and only record what is missing")
    ap.add_argument("--voice", action="store_true")
    ap.add_argument("--storyboard", action="store_true")
    ap.add_argument("--stills", action="store_true")
    ap.add_argument("--keep-frames", action="store_true")
    ap.add_argument("--refinish", action="store_true", help="re-run only the edit from the last film's kept frames")
    ap.add_argument("--check", action="store_true", help="rehearse in replay mode and list requests the recording doesn't have")
    ap.add_argument("--headed", action="store_true")
    args = ap.parse_args()
    if args.storyboard:
        out, t, chapter_len = write_storyboard()
        for ch, s in chapter_len.items():
            print(f"{ch:34} {s:5.0f}s")
        print("wrote", out, f"(narration {t:.0f}s)")
        return
    point_pipeline_here()

    if args.refinish:
        mv.COLD_OPEN = COLD
        mv.make_voice()
        saved = json.loads((WORK / "events.json").read_text(encoding="utf-8"))
        args.keep_frames = True
        mv.finish(type("Cap", (), {"frames": [tuple(f) for f in saved["frame_list"]]})(), saved["events"], args)
        return

    quiet = args.record or args.check
    lengths = mv.make_voice() if not quiet else {k: 0 for k in LINES}
    if args.voice:
        total = 0
        for k, v in lengths.items():
            total += v
            print(f"{k:9} {v:5.1f}s")
        print(f"total narration {total:.0f}s ({total / 60:.1f} min)")
        return

    from playwright.sync_api import sync_playwright
    if sys.platform == "win32":  # an idle sleep mid-film freezes the screencast for as long as the machine sleeps
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)
    MODE = "record" if args.record else "film"
    log = WORK / "server.log"
    start_server(args.resume, log)  # seeds REC first if it doesn't exist
    agents_now = api("GET", "/api/assistants")
    print("built-in agents", sum(1 for a in agents_now if a.get("builtin")), "of", len(agents_now), flush=True)  # "Sixty two" in agents1
    if MODE == "film" and not args.check:
        mv.STAMPS = json.loads(REC.read_text(encoding="utf-8"))
        mv.COLD_OPEN = COLD
    failed = None
    cap = None
    d = None
    rid = None
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="msedge", headless=not args.headed, args=["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--force-color-profile=srgb"])
            ctx = browser.new_context(viewport={"width": mv.VIEW[0], "height": mv.VIEW[1]}, device_scale_factor=mv.DSF, accept_downloads=True)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.add_init_script(mv.INIT)
            page.add_init_script(path=str(FILM / "overlay.js"))
            page.goto(f"http://localhost:{PORT}/")
            page.evaluate("sessionStorage.filmHour = '10'")
            page.goto(f"http://localhost:{PORT}/")
            page.wait_for_selector(".greeting")
            page.wait_for_timeout(1500)
            d = mv.Director(page, MODE == "film" and not args.check, lengths)
            if d.film:
                cap = mv.Capture(page)
                cap.start()
            started = time.time()
            try:
                rid = run_film(d, log)
            except Exception as e:
                page.screenshot(path=str(WORK / "failed.png"))  # what the screen showed when a step broke
                if not (args.check or args.record):
                    raise
                failed = e
            if cap:
                cap.stop()
            if MODE == "record" and rid:  # the architecture review autopilot started: let it finish so it is saved
                d.wait_for(lambda: wt.stage_of(rid, "arch")["status"] in ("review", "rework"), 1500)
            browser.close()
            print("errors", errors, "took", round(time.time() - started), "s", flush=True)
    finally:
        stop_server()

    if args.check or args.record:
        found = misses(log)
        for line in found:
            print(line)
        if args.record:
            db = json.loads(REC.read_text(encoding="utf-8"))
            print("recorded runs", sum(len(v) for v in db["runs"].values()), "completes", sum(len(v) for v in db["completes"].values()))
        print(f"{len(found)} request(s) not in the recording" + (f"; the rehearsal stopped at: {failed!r} (see {WORK / 'failed.png'})" if failed else ""))
        sys.exit(1 if (found and args.check) or failed else 0)
    mv.finish(cap, d.events, args)


if __name__ == "__main__":
    main()
