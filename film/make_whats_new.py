"""Lumen "What's new": the everyday features of the latest update, one chapter per theme, filmed from the real app.

  python film/make_whats_new.py --storyboard  Write film/out/lumen-whats-new-storyboard.html (scenes, narration, lengths).
  python film/make_whats_new.py --check       Rehearse every scene in replay mode (no capture, no narration) and list every
                                              request the recording doesn't have yet. Builds film/recordings/whats-new from
                                              the v5 recording first if it doesn't exist. Exits non-zero if anything is missing.
  python film/make_whats_new.py --record --resume   Replay what is recorded and send only the missing requests to the real
                                              AI engine (Claude Code), saving them. (Only "Draft it" is new.)
  python film/make_whats_new.py --voice       Make the narration only (Kokoro, local) and print each line's length.
  python film/make_whats_new.py               Film the app (replaying the recording), then mix and encode
                                              film/out/lumen-whats-new.mp4 (plus .srt, .vtt, chapters and thumbnail).
  python film/make_whats_new.py --stills      Film, then save a contact sheet of frames instead of encoding.
  python film/make_whats_new.py --keep-frames Film and encode, but keep the frames so --refinish can re-run the edit.
  python film/make_whats_new.py --refinish    Re-run only the edit (trim, cold open, audio, captions, encode) from kept frames.
  --headed shows the browser window.

The viewer is "you" and the name on screen is Alex, as in explainer v5. Chats the film searches, deletes and restores are
made off camera before filming starts, from answers recorded for v5 (genuine Claude Code answers, replayed). New
recordings: the workflow "Draft it" suggestion, and a third answer (and title) for the Requirements Coach starter, which
the film sends three times while v5 had two. The team library is a throw-away folder beside the repository ("Lumen
film\\Team library", written here; Lumen refuses one inside its own folder), chosen on camera. For "Always up to date",
Lumen is restarted under a chapter card as if it had been updated (one built-in agent's saved copy is made older,
another is marked as the person's own change), without the replay and with GitHub Copilot hidden from it, so Settings
shows a real "isn't set up yet" card. Nothing after that restart asks the AI engine anything. The shared pipeline lives
in make_video.py; main() points it at this film's files, so importing this module changes nothing there.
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

FILM = mv.FILM
NAME = "lumen-whats-new"
REC = FILM / "recordings" / "whats-new" / "recording.json"
WORK = FILM / ".work-whats-new"
WORKSPACE = WORK / "Lumen"
# Lumen refuses a team library inside its own app folder (this repository), so the film's one sits beside it.
TEAM = mv.ROOT.parent / "Lumen film" / "Team library"
VO = FILM / "vo" / "whats-new"
SEEDS = [FILM / "recordings" / "v5" / "recording.json"]
RERECORD = []
USER = "Alex"
PORT = mv.PORT
api = mv.api
COLD_TITLE = "What's new, at a glance"
# Marks logged by the scenes, and how much each is sped up in the cold open.
COLD = [("find", 1.6), ("undo", 1.6), ("shared", 1.4), ("draft", 2.2)]
SERVER = None  # the running Lumen server (restarted by the "Always up to date" chapter)

CHAPTERS = {
    "intro": "What's new in Lumen",
    "find": "Find anything",
    "safety": "Safety nets",
    "background": "Keep working while Lumen replies",
    "team": "Share with your team",
    "workflows": "Workflows in plain words",
    "updates": "Always up to date",
    "control": "You stay in control",
    "close": "Find it, keep it, share it",
}

# ------------------------------------------------------------------ narration
LINES = {
    "cold": "Find anything with one key, undo what a reply changed, share your best agents with the team, and draft a workflow from one sentence. Here's what's new in Lumen.",
    "intro1": "Lumen puts AI agents in a friendly chat window on your own computer. This update is all about the everyday. Finding your work, getting it back, and keeping the whole team in step.",
    "find1": "Start with Find. Click it, or press Control K from anywhere, and one box searches your agents, guided tasks, prompts, workflows, and chats, all at once.",
    "find2": "Move with the arrow keys and press Enter. Lumen takes you straight there, with the agent ready in a new chat.",
    "find3": "Search now looks inside your chats, too. Type something that was said, and the In messages list finds it. Click a result, and the chat opens at that very message.",
    "find4": "And the Agents page is tidier. Agents are grouped by the kind of work they do, so you can browse project plans, security, or data, without reading sixty cards.",
    "safe1": "Deleted a chat by mistake? It isn't gone. The note that pops up has an Undo button.",
    "safe2": "Missed it? Deleted chats, at the bottom of the list, keeps them for thirty days. Restore brings one back.",
    "safe3": "When you let Lumen edit your files, each reply now says what it changed or created.",
    "safe4": "Undo these changes puts everything back as it was. Changed your mind again? Redo brings the reply's version back.",
    "safe5": "Everything you've built, agents, prompts, workflows, and months of chats, now backs up to one file, from Settings.",
    "safe6": "Restore checks the file first and shows what it holds. Add it to what's here, or replace it all. Either way, Lumen saves a copy of what's here first.",
    "bg1": "Long replies don't hold you up any more. Ask something, then move on to another chat. The reply keeps going.",
    "bg2": "When it's ready, a dot marks the chat as unread, and the browser tab counts what's waiting.",
    "bg3": "Turn on notifications in Settings, and Lumen tells you even when you're working in another window.",
    "bg4": "Even refreshing or closing the page doesn't stop a reply. Come back, and you see the reply so far, still being written.",
    "team1": "Teams can now share their best agents, guided tasks, and prompts. Choose a shared team folder in Settings, and everyone's Lumen reads it.",
    "team2": "Shared items get their own tab and a Shared badge. Use them as they are, or make your own copy to change.",
    "team3": "Made something good yourself? Share with my team puts a copy in the folder, for everyone.",
    "wf1": "Building a workflow is simpler, too. Describe your process in a sentence, and Draft it suggests the stages.",
    "wf2": "Each stage shows just the basics. Who does it, which agent, and the instructions. Everything else waits under More options.",
    "wf3": "Chips drop the source files, or an earlier stage's output, into the instructions for you. And nothing is saved until you create the workflow.",
    "up1": "When Lumen is updated, built-in agents and prompts now update themselves. A short note says how many.",
    "up2": "Lumen also opens faster. Your chats appear straight away, while it checks your AI tools behind the scenes.",
    "up3": "If you changed a built-in yourself, your version is kept, and marked Update available. Compare the two side by side, then keep yours or take the new one.",
    "ctl1": "Working with sensitive material? Turn the web off, for this chat from the access menu, or for every chat in Settings.",
    "ctl2": "The message box shows it, and Lumen won't search or read web pages in this chat.",
    "ctl3": "If an AI tool isn't set up yet, Settings now says so in plain words, with the steps to follow, and a button to copy them for your IT team.",
    "ctl4": "And Show the welcome again walks you through your name, your AI engine, and your notebook folder once more.",
    "close": "Find it fast, get it back, keep working while Lumen does, and share what works with your team.",
    "end": "Lumen. The power of AI agents, made friendly for everyone on the team.",
}

# ------------------------------------------------------------------ storyboard: (chapter, what's on screen, narration keys)
SCENES = [
    ("Cold open", "Montage, sped up: Find opening with Control K and filling as \"budget\" is typed · Undo these changes → Changes undone · "
     "Make my own copy on a shared agent · Draft it filling in a workflow's stages.", ["cold"]),
    ("What's new in Lumen", "Title card: Lumen logo, \"What's new in Lumen\", \"The everyday, made easier\".", ["intro1"]),
    ("Find anything", "Home screen. Hover the Find button (Ctrl K hint) → press Control K → the Find dialog; type \"budget\": Agents, Guided tasks, "
     "Prompts and Chats groups fill in. Zoom on the dialog.", ["find1"]),
    ("Find anything", "Arrow down twice and back up, Enter on Budget Controller → the home screen with Budget Controller in the message box. "
     "Zoom on the message box.", ["find2"]),
    ("Find anything", "Sidebar Search chats: type \"help desk\" → an \"In messages\" group with the password reset chat and the matching words. "
     "Zoom on the sidebar → click the result → the chat opens scrolled to that answer, highlighted.", ["find3"]),
    ("Find anything", "Agents page: zoom on the category tabs; click Project plans, Security, Data, then All.", ["find4"]),
    ("Safety nets", "Sidebar: ⋯ on the \"late tasks\" chat → Delete. Zoom on the toast \"Chat deleted · Undo\" → click Undo: the chat is back.", ["safe1"]),
    ("Safety nets", "Delete it again → \"Deleted chats (1)\" at the bottom of the list → the Deleted chats dialog (title, agent, removal date). "
     "Zoom → Restore → toast \"Chat restored\".", ["safe2"]),
    ("Safety nets", "Open the chat where the Contoso CRM sample's guided task \"Update plan from progress sheet\" (status date 2026-10-30, run off "
     "camera) saved an updated plan. Zoom on the line under the reply: \"This reply created 1 file\" with Undo these changes.", ["safe3"]),
    ("Safety nets", "Undo these changes → the dialog lists the file → Undo changes → \"Changes undone.\" with Redo. Zoom; hover Redo.", ["safe4"]),
    ("Safety nets", "Settings → Advanced → Back up and restore. Zoom → Back up now → toast \"Backup saved as … with your other downloads.\"", ["safe5"]),
    ("Safety nets", "Restore from a backup… → choose the backup just made → the Restore dialog: a table of chats, agents, guided tasks, prompts, "
     "workflows (total, new here, already here). Zoom → Cancel.", ["safe6"]),
    ("Keep working", "New chat with the Requirements Coach: send its first starter. While the answer streams, click another chat in the sidebar; "
     "the new chat shows its live dot.", ["bg1"]),
    ("Keep working", "The reply finishes: the unread dot appears on the chat. Zoom on the sidebar; a badge shows the browser tab's title, \"(1) Lumen\". "
     "Open the chat: the dot clears.", ["bg2"]),
    ("Keep working", "Settings: zoom on Notifications, \"Tell me when a reply is ready\". Close.", ["bg3"]),
    ("Keep working", "New chat, same starter, send → after a second the page is refreshed → the chat comes back with the reply so far, still "
     "streaming. Zoom on the reply.", ["bg4"]),
    ("Share with your team", "Settings → Team library → Browse: the folder picker; type the team folder (one agent, one guided task, two prompts "
     "shared by Priya) → Use this folder. Zoom: the folder and \"Shared with you: 1 agent, 1 guided task and 2 prompts\".", ["team1"]),
    ("Share with your team", "Agents page → Shared tab: the Steering Pack Writer card with its Shared badge. Zoom → Make my own copy → toast "
     "\"Your own copy … is saved\".", ["team2"]),
    ("Share with your team", "My agents tab → ⋯ on the copy → hover \"Share with my team\".", ["team3"]),
    ("Workflows in plain words", "Lifecycle → Create workflow. Type a one-sentence process into \"Describe your process\" → Draft it (the one new "
     "recorded AI request) → the name and stages fill in. Zoom on the flow.", ["wf1"]),
    ("Workflows in plain words", "Zoom on the first stage: Stage name, Done by, Agent, Instructions, Needs a person's approval. Open its More options "
     "(\"More options · 1 in use\"), zoom, close it.", ["wf2"]),
    ("Workflows in plain words", "Stage 2: click the chip \"+ Earlier stages' outputs\"; zoom on the instructions with the inserted placeholder. Cancel.", ["wf3"]),
    ("Always up to date", "Chapter card while Lumen is restarted as after an update. The page is loaded again; zoom on the toast \"1 built-in agent or prompt was updated.\"", ["up1"]),
    ("Always up to date", "Home screen: the chats show at once; hover the chat list and the engine line under Alex's name.", ["up2"]),
    ("Always up to date", "Agents page, search \"requirements coach\": the card shows Update available. Click → the dialog compares \"Your version\" "
     "and the new one side by side. Zoom → Keep mine.", ["up3"]),
    ("You stay in control", "New chat → access pill → menu with \"Web: on\" → click it → toast \"The web is off for this chat\".", ["ctl1"]),
    ("You stay in control", "Zoom on the message box: the \"No web\" mark on the access pill and \"The web is off for this chat.\" "
     "Settings: zoom on \"Let Lumen use the web\".", ["ctl2"]),
    ("You stay in control", "Settings → AI engine: GitHub Copilot \"isn't set up on this computer yet\" → How to set this up: numbered steps with "
     "Copy buttons. Zoom; hover \"Copy these steps for my IT team\".", ["ctl3"]),
    ("You stay in control", "Settings → Show the welcome again → the welcome opens. Zoom → close it.", ["ctl4"]),
    ("Find it, keep it, share it", "Closing card with pills: Find · In messages · Deleted chats · Undo file changes · Backup · Replies keep going · "
     "Team library · Draft it · Updates · Web switch · Nothing loaded from the internet by the page.", ["close"]),
    ("End", "End card: Lumen, \"The power of AI agents, made friendly for everyone on the team.\"", ["end"]),
]

# ------------------------------------------------------------------ requests (all replay from v5, except DESCRIBE)
ASK_LATE = "Which tasks are running late, and who owns them? Keep it short. "  # + "/Contoso" file mention (v5)
ASK_LUMEN = "Which agent should I use to check our budget against actuals?"  # v5
DESCRIBE = "Assess a change request, have the change manager approve it, then update the training plan and write a short note for the people affected."
SEARCH = "help desk"  # in the Requirements Coach's recorded answer, not in any chat title

# The team library: what a colleague, Priya, has shared (fictional).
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


# ------------------------------------------------------------------ server
def server_env(replay=True, record=False):
    env = {**os.environ, "PORT": str(PORT), "LUMEN_DATA": str(WORK / "data")}
    if record:
        env.update({"LUMEN_RECORD_RESUME": "1", "LUMEN_RECORD": str(REC)})
    elif replay:
        env.update({"LUMEN_REPLAY": str(REC), "LUMEN_REPLAY_CPS": "1000", "LUMEN_REPLAY_STEP_MS": "650", "LUMEN_REPLAY_COMPLETE_MS": "1400"})
    return env


def launch(env, log=None):
    global SERVER
    with socket.socket() as s:  # a stale server on this port would silently take every request
        if s.connect_ex(("127.0.0.1", PORT)) == 0:
            sys.exit(f"Port {PORT} is already in use. Stop whatever is listening there and try again.")
    out = open(log, "a", encoding="utf-8") if log else None
    SERVER = subprocess.Popen(["node", "server.js"], cwd=mv.ROOT, env=env, stdout=out, stderr=subprocess.STDOUT if out else None)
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


def start_server(mode, resume=False, log=None):
    """A fresh data folder and workspace (and team library folder, not yet chosen), Alex, the replay or the recording."""
    shutil.rmtree(WORK / "data", ignore_errors=True)
    shutil.rmtree(WORKSPACE, ignore_errors=True)
    shutil.rmtree(TEAM, ignore_errors=True)
    WORKSPACE.mkdir(parents=True)
    write_team_library()
    if log:
        pathlib.Path(log).write_text("", encoding="utf-8")
    if mode == "record":
        REC.parent.mkdir(parents=True, exist_ok=True)
        if not resume or not REC.exists():
            shutil.rmtree(REC.parent, ignore_errors=True)
            print("seeded", mv.build_seed(), flush=True)
    elif not REC.exists():
        print("seeded", mv.build_seed(), flush=True)
    launch(server_env(record=mode == "record"), log)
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


def without_copilot(env):
    """Lumen's view of this computer without GitHub Copilot, so Settings shows its "isn't set up yet" card: every PATH
    folder that holds it left out, and the app-data folders where Lumen also looks for it pointed at an empty folder."""
    keep = [p for p in env.get("PATH", "").split(os.pathsep) if p and not any((pathlib.Path(p) / n).exists() for n in ("copilot", "copilot.exe", "copilot.cmd"))]
    empty = WORK / "no-copilot"
    empty.mkdir(parents=True, exist_ok=True)
    return {**env, "PATH": os.pathsep.join(keep), "COPILOT_CLI_PATH": str(empty / "copilot.exe"), "LOCALAPPDATA": str(empty), "APPDATA": str(empty)}


def restart_as_updated(log=None):
    """Lumen ends and starts again on the same data, as after an update: older built-ins, no replay, no Copilot."""
    stop_server()
    age_builtins()
    env = without_copilot(server_env(replay=False))
    for k in ("LUMEN_REPLAY", "LUMEN_RECORD", "LUMEN_RECORD_RESUME"):
        env.pop(k, None)
    launch(env, log)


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
    d.card(f'<div class="kicker rise">What\'s new in Lumen</div><h1 class="rise" style="animation-delay:.15s"><em>{CHAPTERS[key]}</em></h1>',
           persist=persist, hold=hold)
    if not persist:
        d.uncard(700)


def reload_home(page):
    """Load the page again, at the home screen."""
    page.evaluate("location.hash = '#/'")
    page.reload()
    page.wait_for_selector(".greeting", timeout=30000)


def go(d, nav):
    d.click(f'.nav-item[data-nav="{nav}"]')
    d.wait(0.7)


def close_modal(d):
    """Close the dialog on top with its own X (if one is still open: some close themselves)."""
    if d.exists("#modalRoot .modal-backdrop:last-child .modal-head [data-x]"):
        d.click("#modalRoot .modal-backdrop:last-child .modal-head [data-x]")
        d.wait(0.4)


CHATS = {}  # the chats made off camera by prepare(): "coach", "ask", "late" -> id


def current_chat(page):
    page.wait_for_function("() => location.hash.includes('c/')", timeout=30000)
    return page.evaluate("location.hash.split('c/')[1]")


def clear_search(d):
    d.page.fill("#searchInput", "")
    d.page.locator("#searchInput").dispatch_event("input")
    d.wait(0.4)


def coach_starter(d):
    """A new chat with the Requirements Coach and its first starter in the box (the v5 recording has its answer)."""
    d.click("#newChatBtn")
    d.wait(0.6)
    d.click("#assistantPill")
    d.wait(0.5)
    d.type("requirements")
    d.wait(0.5)
    d.click('.menu-item:has-text("Requirements Coach")')
    d.wait(0.6)
    d.click('[data-qp="starter:requirements-coach:0"]')
    d.wait(0.4)


# ------------------------------------------------------------------ off camera: the chats the film works with
def prepare(page):
    """Before filming: three recorded chats (the password reset stories, which agent for the budget, the late tasks in
    the CRM sample), with the CRM sample as the project folder. Fast moves, nothing captured."""
    s = mv.Director(page, False, {})
    coach_starter(s)
    before = s.replies()
    s.click("#sendBtn")
    s.wait_reply(before)
    CHATS["coach"] = current_chat(page)
    s.click("#newChatBtn")
    s.click("#assistantPill")
    s.type("Lumen")
    s.key("Enter")
    s.wait(0.4)
    s.click("#input")
    s.type(ASK_LUMEN)
    before = s.replies()
    s.key("Enter")
    s.wait_reply(before)
    CHATS["ask"] = current_chat(page)
    go(s, "samples")
    s.click('[data-install-demo="crm"]')
    page.wait_for_selector(".demo-banner")
    s.click("#newChatBtn")
    s.wait(0.6)
    s.click("#input")
    s.type(ASK_LATE)
    s.type("/Contoso")
    page.wait_for_selector(".mention-menu .menu-item", timeout=15000)
    s.wait(0.4)
    s.key("Enter")
    s.wait(0.6)
    before = s.replies()
    s.key("Enter")
    s.wait_reply(before)
    CHATS["late"] = current_chat(page)
    # The CRM sample's plan update (edit access, recorded in v5): its reply saves an updated plan, which the film undoes.
    s.click("#newChatBtn")
    s.wait(0.6)
    s.click('.demo-actions [data-recipe="plan-update-progress"]')
    s.wait(0.6)
    s.click('.modal [data-field="status"]')
    s.type("2026-10-30")
    before = s.replies()
    s.click(".modal-foot .btn.grad")
    s.wait_reply(before)
    page.wait_for_selector(".msg.assistant:last-child [data-changes-line]", timeout=30000)
    CHATS["plan"] = current_chat(page)
    s.click("#newChatBtn")
    page.wait_for_selector(".greeting")
    page.wait_for_function("() => document.querySelectorAll('#convList .conv').length >= 3")
    s.wait(1.0)


# ------------------------------------------------------------------ chapters
def intro(d):
    page = d.page
    page.evaluate("Film.hideCursor(true)")
    d.chapter(CHAPTERS["intro"])
    d.card(f'<div class="logo rise">{LOGO}</div><h1 class="rise" style="animation-delay:.2s">What\'s new in <em>Lumen</em></h1>'
           f'<p class="rise" style="animation-delay:.45s">The everyday, made easier</p>', hold=1.2)
    d.mark("title", "start")
    d.say("intro1")
    d.wait(4.0)
    d.uncard(1000)
    page.evaluate("Film.hideCursor(false)")
    d.wait_voice()


def find(d):
    page = d.page
    chapter_card(d, "find")
    d.say("find1")
    d.hover("#findBtn", 700)
    d.zoom(".find-btn", 2.2, 800, pad=40)
    d.wait(0.8)
    d.unzoom(600)
    d.mark("find", "start")
    d.key("Control+k")
    page.wait_for_selector(".find-input")
    d.wait(0.6)
    d.type("budget", 0.13)
    d.wait(0.8)
    d.zoom(".modal.find-modal", 1.3, 900, pad=20)
    d.mark("find", "end")
    d.wait_voice()
    d.say("find2")
    for k in ("ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp"):
        d.key(k)
        d.wait(0.45)
    d.unzoom(500)
    d.key("Enter")
    page.wait_for_selector(".greeting")
    d.wait(0.8)
    d.zoom(".composer", 1.5, 800, pad=60)
    d.wait_voice()
    d.unzoom(600)

    d.say("find3")
    d.click("#searchInput", 600)
    d.type(SEARCH, 0.09)
    page.wait_for_selector("#convList .msg-hit", timeout=15000)
    d.wait(0.6)
    d.zoom("#convList", 1.6, 900, pad=20)
    d.wait(1.4)
    d.unzoom(600)
    d.click("#convList .msg-hit")
    page.wait_for_selector(".msg.assistant .md")
    d.wait(2.2)
    d.wait_voice()
    clear_search(d)

    go(d, "assistants")
    d.say("find4")
    d.zoom(".agent-tabs", 1.5, 900, pad=30)
    for tab in ("Project plans", "Security", "Data"):
        if d.exists(f'[data-agent-tab="{tab}"]'):
            d.click(f'[data-agent-tab="{tab}"]', 500)
            d.wait(0.7)
    d.unzoom(600)
    d.wait(0.8)
    d.wait_voice()
    d.click('[data-agent-tab="All"]', 500)
    d.wait(0.4)


def safety(d):
    page = d.page
    chapter_card(d, "safety")
    row = f'#convList .conv[data-cid="{CHATS["late"]}"]'
    d.say("safe1")
    d.hover(row, 600)
    d.click(f'{row} [data-conv-menu]', 500)
    d.wait(0.5)
    d.click('.menu-item:has-text("Delete")', 500)
    page.wait_for_selector(".toast .toast-action")
    d.wait(0.5)
    d.zoom("#toasts", 1.8, 700, pad=30)
    d.wait(1.0)
    d.click(".toast .toast-action", 600)
    page.wait_for_selector(row)
    d.unzoom(500)
    d.zoom("#convList", 1.5, 700, pad=20)
    d.wait_voice()
    d.unzoom(500)

    d.say("safe2")
    d.hover(row, 500)
    d.click(f'{row} [data-conv-menu]', 500)
    d.wait(0.4)
    d.click('.menu-item:has-text("Delete")', 500)
    page.wait_for_selector("[data-open-trash]")
    d.wait(0.6)
    d.click("[data-open-trash]")
    page.wait_for_selector(".trash-row [data-restore]")
    d.wait(0.5)
    d.zoom(".modal:has(#trashList)", 1.35, 800, pad=20)
    d.wait(1.0)
    d.unzoom(500)
    d.click(".trash-row [data-restore]")
    page.wait_for_selector(row)
    d.wait(0.8)
    d.wait_voice()
    close_modal(d)

    # Undo a reply's file changes: the plan update that prepare() ran in the CRM sample
    d.say("safe3")
    d.click(f'#convList .conv[data-cid="{CHATS["plan"]}"]')
    page.wait_for_selector(".msg.assistant:last-child [data-changes-line]", timeout=30000)
    d.wait(0.4)
    d.reveal(".msg.assistant:last-child [data-changes-line]", "center", 0.9)
    d.zoom(".msg.assistant:last-child [data-changes-line]", 1.8, 900, pad=40)
    d.wait_voice()
    d.mark("undo", "start")
    d.say("safe4")
    d.unzoom(500)
    d.click(".msg.assistant:last-child [data-undo-changes]")
    page.wait_for_selector('.modal-foot button:has-text("Undo changes")')
    d.wait(0.5)
    d.zoom(".modal-backdrop:last-child .modal", 1.4, 700, pad=20)
    d.wait(0.8)
    d.unzoom(400)
    d.click('.modal-foot button:has-text("Undo changes")')
    page.wait_for_selector(".msg.assistant:last-child [data-changes-line].undone")
    d.reveal(".msg.assistant:last-child [data-changes-line]", "center", 0.6)
    d.zoom(".msg.assistant:last-child [data-changes-line]", 1.8, 800, pad=40)
    d.mark("undo", "end")
    d.hover(".msg.assistant:last-child [data-redo-changes]", 600)
    d.wait_voice()
    d.unzoom(500)

    # Back up and restore
    d.say("safe5")
    d.click("#settingsBtn")
    page.wait_for_selector("#sBackup", state="attached")
    d.wait(0.4)
    d.click("details.advanced > summary")
    d.wait(0.4)
    d.reveal("#backupField", "center", 0.6)
    d.zoom("#backupField", 1.5, 800, pad=30)
    d.click("#sBackup", 600)
    page.wait_for_selector('.toast:has-text("Backup saved")', timeout=30000)
    d.wait(0.6)
    d.unzoom(500)
    d.zoom("#toasts", 1.6, 600, pad=30)
    d.wait_voice()
    d.unzoom(500)
    zipfile = backup_zip()
    page.once("filechooser", lambda fc: fc.set_files(str(zipfile)))
    d.say("safe6")
    d.click("#sRestore", 600)
    page.wait_for_selector(".modal.backup-restore", timeout=30000)
    d.wait(0.6)
    d.zoom(".modal.backup-restore", 1.25, 900, pad=20)
    d.wait(1.0)
    d.wait_voice()
    d.unzoom(600)
    d.click('.modal.backup-restore .modal-foot button:has-text("Cancel")')
    d.wait(0.4)
    close_modal(d)


def background(d):
    page = d.page
    chapter_card(d, "background")
    other = CHATS["ask"]
    d.say("bg1")
    coach_starter(d)
    before = d.replies()
    d.click("#sendBtn")
    page.wait_for_selector(".msg.assistant .md", timeout=30000)
    d.wait(1.0)
    d.click(f'#convList .conv[data-cid="{other}"]')
    d.wait(0.6)
    d.zoom("#convList", 1.6, 800, pad=20)
    d.wait_voice()
    page.wait_for_selector("#convList .conv .unread-dot", timeout=120000)
    d.say("bg2")
    d.wait(0.6)
    d.js("() => Film.badge('🗂️ Browser tab: ' + document.title)")
    d.wait_voice()
    d.js("() => Film.badge(null)")
    d.unzoom(500)
    d.click("#convList .conv:has(.unread-dot)")
    d.wait(1.0)
    del before

    d.say("bg3")
    d.click("#settingsBtn")
    page.wait_for_selector("#sNotify")
    d.wait(0.4)
    d.reveal("#sNotify", "center", 0.6)
    d.zoom("#sNotify", 1.6, 800, pad=40)
    d.hover("#sNotify", 600)
    d.wait_voice()
    d.unzoom(500)
    close_modal(d)

    d.say("bg4")
    coach_starter(d)
    d.click("#sendBtn")
    page.wait_for_selector(".msg.assistant .md", timeout=30000)
    page.wait_for_function("() => location.hash.includes('c/')", timeout=30000)
    d.wait(1.6)
    d.log("click")
    page.reload()
    page.wait_for_selector(".msg.assistant", timeout=30000)
    d.wait(0.4)
    d.reveal(".msg.assistant:last-child", "start", 0.6)
    d.zoom("#messages", 1.15, 800, pad=0)
    d.wait_voice()
    d.wait(1.2)  # still being written; the film moves on (the reply finishes behind the next chapter)
    d.unzoom(500)


def team(d):
    page = d.page
    chapter_card(d, "team")
    d.say("team1")
    d.click("#settingsBtn")
    page.wait_for_selector("#teamField")
    d.wait(0.4)
    d.reveal("#teamField", "center", 0.6)
    d.click("#sTeamBrowse")
    page.wait_for_selector("#fpPath")
    d.wait(0.8)
    d.click("#fpPath", 500)
    page.keyboard.press("Control+a")
    d.type(str(TEAM), 0.015)
    d.key("Enter")
    d.wait(0.6)
    d.click('.modal-foot button:has-text("Use this folder")')
    page.wait_for_selector("#teamField .team-counts", timeout=60000)
    d.wait(0.5)
    d.reveal("#teamField", "center", 0.6)
    d.zoom("#teamField", 1.6, 800, pad=30)
    d.wait(1.2)
    d.wait_voice()
    d.unzoom(500)
    close_modal(d)

    d.say("team2")
    go(d, "assistants")
    d.click('[data-agent-tab="Shared"]')
    d.wait(0.8)
    d.zoom(".page-inner", 1.3, 900, pad=10)
    d.wait(0.8)
    d.mark("shared", "start")
    d.unzoom(500)
    d.click("[data-copy-assistant]")
    page.wait_for_selector('.toast:has-text("Your own copy")', timeout=30000)
    d.wait(0.5)
    d.zoom("#toasts", 1.6, 600, pad=30)
    d.mark("shared", "end")
    d.wait_voice()
    d.unzoom(500)

    d.say("team3")
    d.click('[data-agent-tab="My agents"]')
    d.wait(0.8)
    d.click(".page-inner [data-assistant-menu]")
    d.wait(0.5)
    d.zoom(".menu", 1.6, 700, pad=30)
    d.hover('.menu-item:has-text("Share with my team")', 600)
    d.wait_voice()
    d.unzoom(500)
    d.key("Escape")
    d.wait(0.4)
    d.click('[data-agent-tab="All"]', 500)


def workflows(d):
    page = d.page
    chapter_card(d, "workflows", persist=True)
    # Under the card: the copy made in the team chapter has a new random id, and every agent's id is in the "Draft it"
    # request, which then could never replay. Nothing later shows it.
    for a in api("GET", "/api/assistants"):
        if a.get("name") == TEAM_ITEMS["agents/steering-pack-writer.json"]["name"] and not a.get("shared") and not a.get("builtin"):
            api("DELETE", f"/api/assistants/{a['id']}")
    d.uncard(700)
    d.say("wf1")
    go(d, "runs")
    d.click("[data-new-pipeline]")
    page.wait_for_selector("#pipelineDescribe")
    d.wait(0.4)
    d.zoom(".pipeline-draft", 1.5, 800, pad=20)
    d.click("#pipelineDescribe", 500)
    d.type(DESCRIBE, 0.012)
    d.wait(0.3)
    d.unzoom(500)
    d.mark("draft", "start")
    d.click("[data-draft-pipeline]")
    page.wait_for_function("() => { const b = document.querySelector('[data-draft-pipeline]'); return b && !b.disabled; }", timeout=180000, polling=200)
    d.wait(0.8)
    d.zoom("#pipelineFlow", 1.3, 900, pad=10)
    d.mark("draft", "end")
    d.wait_voice()
    d.unzoom(500)

    first = ".pipeline-stage[data-stage-index='0']"
    d.reveal(first, "start", 0.8)
    d.say("wf2")
    d.zoom(f"{first} .pipeline-stage-body", 1.3, 900, pad=20)
    d.wait(1.4)
    d.unzoom(500)
    d.click(f"{first} [data-more-label]")
    d.wait(0.6)
    d.reveal(f"{first} [data-more]", "center", 0.6)
    d.zoom(f"{first} [data-more]", 1.25, 800, pad=10)
    d.wait_voice()
    d.unzoom(500)
    d.click(f"{first} [data-more-label]")
    d.wait(0.4)

    second = ".pipeline-stage[data-stage-index='1']"
    d.reveal(f"{second} .pipeline-chips", "center", 0.8)
    d.say("wf3")
    d.zoom(f"{second} .pipeline-field", 1.6, 800, pad=20)
    chip = second + ' [data-insert="{{sources}}"]'
    if d.exists(chip):
        d.click(chip, 600)
    d.wait(1.2)
    d.wait_voice()
    d.unzoom(500)
    d.click('.modal-foot button:has-text("Cancel")')
    d.wait(0.5)


def updates(d, log=None):
    page = d.page
    d.click("#newChatBtn")  # the reload below opens at the home screen
    chapter_card(d, "updates", persist=True)
    d.wait(0.6)
    d.say("up1")
    restart_as_updated(log)
    d.uncard(600)
    page.reload()  # the note shows for 6 seconds from the moment the page loads
    page.wait_for_selector(".greeting", timeout=30000)
    page.wait_for_selector('.toast:has-text("built-in")', timeout=30000)
    d.zoom("#toasts", 1.7, 600, pad=30)
    d.wait(1.4)
    d.wait_voice()
    d.unzoom(500)
    d.say("up2")
    d.hover("#convList", 700)
    d.wait(0.8)
    d.hover(".user-meta", 700)  # the engine line under the name: "Checking…" for a moment, then the engine
    d.wait_voice()

    go(d, "assistants")
    d.click("#agentSearch", 500)
    d.type("requirements coach", 0.05)
    page.wait_for_selector("[data-builtin-update]")
    d.wait(0.6)
    d.say("up3")
    d.zoom(".page-inner", 1.35, 800, pad=10)
    d.wait(0.8)
    d.unzoom(500)
    d.click("[data-builtin-update]")
    page.wait_for_selector(".modal.builtin-update")
    d.wait(0.6)
    d.zoom(".modal.builtin-update", 1.25, 900, pad=20)
    d.wait_voice()
    d.unzoom(500)
    d.click('.modal.builtin-update .modal-foot button:has-text("Keep mine")')
    d.wait(0.8)
    d.page.fill("#agentSearch", "")
    d.page.locator("#agentSearch").dispatch_event("input")


def control(d):
    page = d.page
    chapter_card(d, "control")
    d.say("ctl1")
    d.click("#newChatBtn")
    d.wait(0.5)
    d.click("#accessPill")
    d.wait(0.6)
    d.zoom(".menu", 1.5, 700, pad=30)
    d.wait(0.8)
    d.click('.menu-item:has-text("Web: on")', 600)
    d.wait(0.6)
    d.unzoom(500)
    d.wait_voice()
    d.say("ctl2")
    d.zoom(".composer", 1.5, 800, pad=50)
    d.wait_voice()
    d.unzoom(500)

    d.click("#settingsBtn")
    page.wait_for_selector("#sWeb")
    d.wait(0.5)
    d.reveal("#sWeb", "center", 0.6)
    d.zoom("#sWeb", 1.6, 700, pad=40)
    d.wait(0.6)
    d.unzoom(500)
    d.reveal("#engineField", "center", 0.8)
    d.say("ctl3")
    d.zoom("#engineField", 1.4, 800, pad=20)
    d.wait(0.8)
    d.click('[data-engine-how] > summary', 600)
    d.wait(0.6)
    d.unzoom(400)
    d.reveal("[data-engine-how]", "center", 0.6)
    d.zoom("[data-engine-how]", 1.4, 800, pad=20)
    d.hover("[data-copy-steps]", 700)
    d.wait_voice()
    d.unzoom(500)
    d.reveal("#sWelcome", "center", 0.8)
    d.say("ctl4")
    d.click("#sWelcome", 600)
    d.wait(1.2)
    d.zoom(".modal-backdrop:last-child .modal", 1.2, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)
    d.key("Escape")
    d.wait(0.6)


def close(d):
    page = d.page
    d.third(None)
    d.chapter(CHAPTERS["close"])
    page.evaluate("Film.hideCursor(true)")
    d.card('<div class="kicker rise">What\'s new in Lumen</div><h1 class="rise" style="animation-delay:.15s;font-size:64px">Find it. <em>Keep it.</em> Share it.</h1>'
           '<div class="pills rise" style="animation-delay:.5s"><span>🔎 Find with Ctrl K</span><span>💬 Search inside chats</span><span>🗂️ Agents by category</span>'
           '<span>🗑️ Deleted chats with Undo</span><span>↩️ Undo file changes</span><span>💾 Backup and restore</span><span>⏳ Replies keep going</span>'
           '<span>🔴 Unread marks and notifications</span><span>👥 Team library</span><span>✨ Draft a workflow</span><span>🔄 Built-ins that update themselves</span>'
           '<span>🌐 A web on and off switch</span><span>🔒 The page loads nothing from the internet</span></div>')
    d.say("close")
    d.wait_voice(0.6)
    d.card(f'<div class="logo rise">{LOGO}</div><h1 class="rise" style="animation-delay:.2s"><em>Lumen</em></h1>'
           f'<p class="rise" style="animation-delay:.4s">The power of AI agents, made friendly for everyone on the team.</p>'
           f'<p class="rise" style="animation-delay:1s;font-size:24px">Try it yourself in your browser, nothing to install · dtomyn.github.io/CLIChat</p>')
    d.say("end")
    d.wait_voice(1.6)


def run_film(d, log=None):
    intro(d)
    find(d)
    safety(d)
    background(d)
    team(d)
    workflows(d)
    updates(d, log)
    control(d)
    close(d)
    if d.chapters_at:
        print(f"WARNING chapter never started: {d.chapters_at}", flush=True)


# ------------------------------------------------------------------ storyboard
def write_storyboard():
    point_pipeline_here()
    lengths = mv.make_voice()
    t, rows = 0.0, []
    for i, (chapter, visual, keys) in enumerate(SCENES, 1):
        dur = sum(lengths.get(k, 0) for k in keys)
        rows.append(f'<section class="scene"><div class="meta"><span class="no">{i}</span><span class="ch">{html.escape(chapter)}</span>'
                    f'<span class="tm">narration {int(t // 60)}:{int(t % 60):02d} · {dur:.0f}s</span></div><div class="grid"><div class="vis"><p class="what">{html.escape(visual)}</p></div>'
                    f'<div class="vo">{"".join(f"<p><b>{k}</b> {html.escape(LINES[k])}</p>" for k in keys)}</div></div></section>')
        t += dur
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>What's new in Lumen: storyboard</title><style>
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
<h1>What's new in <em>Lumen</em></h1>
<p class="sub">Storyboard for a short explainer about the everyday features of the latest update (Lumen PR #46, branch feat/proposed-intents) · audience: BAs, PMs and delivery leads · real app, throw-away data · the AI answers are the v5 explainer's recorded Claude Code answers, replayed; one new request (Draft it) · generated by film/make_whats_new.py --storyboard</p>
<div class="facts"><span>Viewer: "you", name on screen Alex</span><span>Sample: Contoso CRM Migration (demo)</span><span>Team library: shared by Priya (fictional)</span>
<span>Chapters: Find · Safety nets · Keep working · Team · Workflows · Up to date · Control</span><span>Left out: browser tests, long-chat replay, schedule timing, upload limit</span></div>
<h2>What's new in Lumen <span class="len">{NAME}.mp4 · narration {int(t // 60)} min {int(t % 60)} s</span></h2>
{"".join(rows)}
</main></body></html>"""
    out = mv.OUT / f"{NAME}-storyboard.html"
    mv.OUT.mkdir(parents=True, exist_ok=True)
    out.write_text(page, encoding="utf-8")
    return out, t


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
        out, t = write_storyboard()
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
            print(f"{k:7} {v:5.1f}s")
        print(f"total narration {total:.0f}s ({total / 60:.1f} min)")
        return

    from playwright.sync_api import sync_playwright
    if sys.platform == "win32":  # an idle sleep mid-film freezes the screencast for as long as the machine sleeps
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)
    mode = "record" if args.record else "film"
    log = WORK / "server.log"
    start_server(mode, args.resume, log)  # seeds REC first if it doesn't exist
    if mode == "film" and not args.check:
        mv.STAMPS = json.loads(REC.read_text(encoding="utf-8"))
        mv.COLD_OPEN = COLD
    failed = None
    cap = None
    d = None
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
            page.wait_for_timeout(1000)
            prepare(page)
            d = mv.Director(page, mode == "film" and not args.check, lengths)
            if d.film:
                cap = mv.Capture(page)
                cap.start()
            started = time.time()
            try:
                run_film(d, log)
            except Exception as e:
                page.screenshot(path=str(WORK / "failed.png"))  # what the screen showed when a step broke
                if not (args.check or args.record):
                    raise
                failed = e
            if cap:
                cap.stop()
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
