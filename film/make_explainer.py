"""Lumen explainer v5: what Lumen can do, one chapter per capability, filmed from the real app.

  python film/make_explainer.py --check       Rehearse every scene in replay mode (no capture, no narration) and list every
                                              request the recording doesn't have yet. Builds film/recordings/v5 from the
                                              seeds first if it doesn't exist. Exits non-zero if anything is missing.
  python film/make_explainer.py --record --resume   Replay what is recorded and send only the missing requests to the real
                                              AI engine (Claude Code), saving them.
  python film/make_explainer.py --voice       Make the narration only (Kokoro, local) and print each line's length.
  python film/make_explainer.py               Film the app (replaying the recording), then mix and encode
                                              film/out/lumen-explainer-v5.mp4 (plus .srt, .vtt, chapters and thumbnail).
  python film/make_explainer.py --stills      Film, then save a contact sheet of frames instead of encoding.
  python film/make_explainer.py --keep-frames Film and encode, but keep the frames so --refinish can re-run the edit.
  python film/make_explainer.py --refinish    Re-run only the edit (trim, cold open, audio, captions, encode) from kept frames.
  --headed shows the browser window.

Careful: --record WITHOUT --resume rebuilds film/recordings/v5 from the seeds (v4 first, then how-to v2: where both hold a
request, v4's answer replays) and asks Claude again for every request not in them.

Unlike v4 there are no personas: the viewer is "you", and the name on screen is Alex. Every AI answer is a genuine Claude
Code answer, recorded once and replayed, and is shown briefly: the narration says what kind of thing it is, never what it
found. Azure DevOps is the offline stand-in in film/ado-demo.js (ADO_MOCK). The shared pipeline (Director, capture, voice,
audio, edit) lives in make_video.py; main() points it at this film's files, so importing this module changes nothing there.
"""
import argparse
import json
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import make_video as mv  # noqa: E402
import make_workflow_tour as wt  # noqa: E402

FILM = mv.FILM
NAME = "lumen-explainer-v5"
REC = FILM / "recordings" / "v5" / "recording.json"
WORK = FILM / ".work-explainer"
VO = FILM / "vo" / "v5"
SEEDS = [FILM / "recordings" / "v4" / "recording.json", FILM / "recordings" / "howto-v2" / "recording.json"]
RERECORD = []
ADO_MOCK = FILM / "ado-demo.js"
USER = "Alex"
PORT = mv.PORT
api = mv.api
COLD_TITLE = "Lumen at a glance"
# Marks logged by the scenes, and how much each is sped up in the cold open (about 15 s in all).
COLD = [("picker", 2.5), ("skills", 2.0), ("workflow", 2.5), ("approval", 3.0), ("export", 3.0)]

CHAPTERS = {
    "why": "Why Lumen",
    "home": "Around the home screen",
    "agents": "Agents",
    "build": "Build your own agent",
    "samples": "Bundled samples",
    "skills": "Skills and access",
    "prompts": "Prompts and guided tasks",
    "lifecycle": "Lifecycles and workflows",
    "connectors": "Connectors and engines",
    "export": "Export and take it further",
    "insights": "Insights and Ask about Lumen",
    "close": "A person at every gate",
}

# ------------------------------------------------------------------ narration
LINES = {
    "cold": "Agents, skills, connectors, and guided workflows, in a friendly chat window on your own computer. Here's what Lumen can do.",
    "intro1": "Everyone on the team now has V S Code, GitHub Copilot, and the Claude command line. Powerful tools. But not everyone wants to live in a terminal.",
    "intro2": "Meet Lumen. The same A I agents and skills, behind a friendly chat window that runs on your own computer.",
    "home1": "Lumen greets you by name. Pick an agent right in the message box, or start from one of the quick prompts underneath.",
    "home2": "Along the left, the same rail as Microsoft 365 Copilot. Chat, agents, prompts, and tasks, your notebook, a guided delivery lifecycle, insights, and samples to practise on.",
    "agents1": "Agents are specialists, each with its own instructions and skills. Sixty two come built in, for business analysis, project management, architecture, testing, data, security, and change. Search them by what they do.",
    "agents2": "Pin the ones you use most, and they wait for you in the sidebar.",
    "agents3": "Pick an agent, like the Requirements Coach, and it offers starter prompts. Send one, and the answer streams in, with real headings and tables.",
    "agents4": "Every reply can be retried, branched into a new chat, rated, or exported, and the agent often suggests a next step.",
    "build1": "Can't find the right agent? Build your own. One sentence is enough.",
    "build2": "Lumen drafts the name, the icon, the instructions, and example requests, and switches on the skills it needs.",
    "build3": "Your new agent is saved as its own small file, easy to back up or pass to a colleague.",
    "samples1": "Not ready to use your own files? Samples has realistic, made up projects to practise on. A project management demo, a delivery lifecycle program, a data extract, a security review, and a change program.",
    "samples2": "One click sets one up as your project folder, with the right agent and starter prompts ready to go.",
    "skills1": "Skills are what let an agent do real work. Reading and writing Excel, Microsoft Project, Word, and PowerPoint, tracing requirements, working with Azure DevOps, and more. Each agent has its own set.",
    "skills2": "Mention a file in your message, and Lumen brings in the skill that reads it. You can watch each step as the agent works.",
    "skills3": "Under the message box, you decide what Lumen may do. Just chat, read your files, or create and edit them.",
    "skills4": "When it edits, your original is never touched. It saves a new version, and See changes shows exactly what moved.",
    "prompts1": "Prompts has ready made prompts you can change before sending, like the Prompt Lab in Microsoft 365 Copilot. And you can save your own.",
    "prompts2": "Guided tasks go further. Answer a few simple questions, pick your files, and the right agent produces a finished deliverable.",
    "prompts3": "Need it every week? Set it to repeat. It waits under Tasks, and Lumen runs it while it's open.",
    "life1": "For bigger work, there's the guided delivery lifecycle. One click sets up the lifecycle sample, a program with requirements, designs, and a change request to work from.",
    "life2": "Lumen comes with six built in workflows. Requirements to stories, change request triage, release readiness, architecture review, data mapping, and change impact to training. Each one is yours to copy.",
    "life3": "Or build your own. A stage can be done by an agent or by a person. You decide which stages need a person's approval, which headings an output must have, and whether a review can send work back for another round.",
    "life4": "You can even start a run from a chat. The agent proposes it, and nothing is created until you click Apply.",
    "life5": "On autopilot, ready stages start by themselves, and the run stops wherever a person's approval is needed.",
    "life6": "An agent's decision comes with its reason. And Lumen counts facts in the output itself, in code, each pointing to its file and line.",
    "life7": "Approve, and your name and the time are stamped on the document. Autopilot carries on, and the run's history records who did what.",
    "conn1": "Connectors bring in your team's systems. Connect Azure DevOps once, and agents can read work items, sprints, and the wiki.",
    "conn2": "Ask how the sprint is going, and the answer comes straight from the board.",
    "conn3": "Agents can propose changes too, like a new story. It shows up as a card, and nothing is written to Azure DevOps until you click Apply.",
    "conn4": "Switch on Microsoft 365, and agents can search your documents and meetings. Under the hood, Lumen drives the Claude command line, and GitHub Copilot is one setting away.",
    "export1": "When the work is done, take it with you. Any reply saves as Word, PowerPoint, or Markdown, with real headings, lists, and tables.",
    "export2": "Every agent exports to Microsoft 365 Copilot, or straight into V S Code for GitHub Copilot and Claude Code. Prompts export too.",
    "export3": "And every lifecycle run writes its record to Markdown and Word. When a run is finished, its gate pack checks each output against the approval it was given.",
    "ins1": "Every thumbs up and down lands in Insights, so the team can see which agents and prompts are earning their keep. It all stays on this computer.",
    "ask1": "Not sure where to start? Just ask Lumen about itself. It knows every agent, prompt, workflow, and schedule on this computer.",
    "close": "Through all of it, a person stays at every gate. Agents propose, Lumen counts, and people decide.",
    "end": "Lumen. The power of A I agents, made friendly for everyone on the team.",
}

# ------------------------------------------------------------------ requests that replay from the seeds
ASK_LATE = "Which tasks are running late, and who owns them? Keep it short. "  # + "/Contoso" file mention (how-to v2)
ADO_STORY = ("Add a story under feature #210 so citizens can download a PDF receipt after paying. Tag it FD-012, 2 story points, "
             "Sprint 5, with Given/When/Then acceptance criteria.")  # how-to v2
ASK_LUMEN = "Which agent should I use to check our budget against actuals?"  # v4
AIDLC = mv.WORKSPACE / "Online Permit Renewal (AIDLC sample)"


# ------------------------------------------------------------------ server
def start_server(mode, resume=False, log=None):
    """As make_video.start_server, plus the Azure DevOps stand-in, Alex, and (for --check) the server's output in a file."""
    shutil.rmtree(WORK / "data", ignore_errors=True)
    shutil.rmtree(mv.WORKSPACE, ignore_errors=True)
    mv.WORKSPACE.mkdir(parents=True)
    env = {**os.environ, "PORT": str(PORT), "LUMEN_DATA": str(WORK / "data"), "ADO_MOCK": str(ADO_MOCK)}
    if mode == "record":
        REC.parent.mkdir(parents=True, exist_ok=True)
        if not resume or not REC.exists():
            shutil.rmtree(REC.parent, ignore_errors=True)
            print("seeded", mv.build_seed(), flush=True)
        env["LUMEN_RECORD_RESUME"] = "1"
        env["LUMEN_RECORD"] = str(REC)
    else:
        if not REC.exists():
            print("seeded", mv.build_seed(), flush=True)
        env.update({"LUMEN_REPLAY": str(REC), "LUMEN_REPLAY_CPS": "1500", "LUMEN_REPLAY_STEP_MS": "650", "LUMEN_REPLAY_COMPLETE_MS": "1400"})
    with socket.socket() as s:  # a stale server on this port would silently take every request
        if s.connect_ex(("127.0.0.1", PORT)) == 0:
            sys.exit(f"Port {PORT} is already in use. Stop whatever is listening there and try again.")
    out = open(log, "w", encoding="utf-8") if log else None
    server = subprocess.Popen(["node", "server.js"], cwd=mv.ROOT, env=env, stdout=out, stderr=subprocess.STDOUT if out else None)
    for _ in range(60):
        if server.poll() is not None:
            sys.exit("The Lumen server exited during startup.")
        try:
            api("GET", "/api/status")
            break
        except Exception:
            time.sleep(0.25)
    api("PUT", "/api/settings", {"onboarded": True, "userName": USER, "workspace": str(mv.WORKSPACE), "access": "read", "model": "default",
                                 "theme": "light", "providerId": "claude-cli"})
    return server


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


def hold_answer(d, seconds=3.5):
    """Show the top of the latest answer for a few seconds: enough to see it's real, not to read it."""
    d.reveal(".msg.assistant:last-child .md", "start", 0.8)
    d.wait(seconds)


def go(d, nav):
    d.click(f'.nav-item[data-nav="{nav}"]')
    d.wait(0.7)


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
    d.zoom(".home-inner", 1.3, 1200, pad=40)
    d.say("home1")
    d.wait(0.8)
    d.hover("#assistantPill", 700)
    d.wait(0.8)
    for i in range(min(3, page.locator(".qp-tab:not(.more)").count())):
        d.hover(page.locator(".qp-tab:not(.more)").nth(i), 550)
        d.wait(0.3)
    d.hover(".qp-item", 600)
    d.wait_voice()
    d.unzoom(900)
    d.say("home2")
    for nav in ["home", "assistants", "prompts", "recipes", "files", "runs", "insights", "samples"]:
        sel = f'.rail-item[data-nav="{nav}"]' if nav != "files" else "#filesNavBtn"
        if d.exists(sel):
            d.hover(sel, 420)
            d.wait(0.35)
    d.wait_voice()


def agents(d):
    chapter_card(d, "agents")
    go(d, "assistants")
    d.mark("picker", "start")
    d.say("agents1")
    d.zoom(".page-inner", 1.2, 900, pad=10)
    d.wait(1.4)
    d.unzoom(600)
    d.click("#agentSearch", 500)
    d.type("test")
    d.wait(0.8)
    d.zoom(".page-inner", 1.2, 900, pad=10)
    d.wait(1.4)
    d.unzoom(600)
    d.mark("picker", "end")
    d.wait_voice()
    d.page.fill("#agentSearch", "")
    d.page.locator("#agentSearch").dispatch_event("input")
    d.wait(0.6)
    d.say("agents2")
    d.click('[data-assistant-menu="requirements-coach"]')
    d.wait(0.5)
    d.click('.menu-item:has-text("Pin to sidebar")')
    d.wait(0.8)
    d.zoom("#agentList", 1.8, 800, pad=30)
    d.wait_voice()
    d.unzoom(600)

    d.click("#newChatBtn")
    d.wait(0.6)
    d.say("agents3")
    d.click("#assistantPill")
    d.wait(0.5)
    d.type("requirements")
    d.wait(0.6)
    d.click('.menu-item:has-text("Requirements Coach")')
    d.wait(0.8)
    d.zoom(".qp", 1.5, 900, pad=30)
    d.wait(0.8)
    d.click('[data-qp="starter:requirements-coach:0"]')
    d.wait(0.5)
    d.unzoom(600)
    before = d.replies()
    d.click("#sendBtn")
    d.wait_reply(before)
    d.stamp("Write user stories for a self-service password reset")
    d.wait_voice()
    hold_answer(d)
    d.say("agents4")
    if d.exists(".msg.assistant:last-child .suggest-chips"):
        d.reveal(".msg.assistant:last-child .suggest-chips", "center", 0.8)
        d.hover(".msg.assistant:last-child .suggest-chip", 700)
        d.wait(0.6)
    d.reveal(".msg.assistant:last-child .msg-actions", "center", 0.8)
    d.zoom(".msg.assistant:last-child .msg-actions", 1.7, 900, pad=40)
    d.hover(".msg.assistant:last-child [data-retry]", 600)
    d.wait(0.3)
    d.hover(".msg.assistant:last-child [data-branch]", 600)
    d.wait(0.3)
    d.click(".msg.assistant:last-child [data-rate='up']", 600)  # Insights shows it later
    d.wait(0.3)
    d.hover(".msg.assistant:last-child [data-save-as]", 600)
    d.wait_voice()
    d.unzoom(700)


def build(d):
    chapter_card(d, "build")
    go(d, "assistants")
    d.say("build1")
    d.click(".page-head [data-new-assistant]")
    d.wait(0.6)
    d.click("#magicInput", 500)
    d.type("Helps me write clear UAT test scripts for our CRM rollout")
    d.click("#magicBtn")
    d.page.wait_for_function("() => { const b = document.querySelector('#magicBtn'); return b && !b.disabled; }", timeout=180000, polling=200)
    d.wait(0.4)
    d.wait_voice()
    d.zoom("#previewPane", 1.55, 1000, pad=30)
    d.say("build2")
    d.wait(1.2)
    d.unzoom(700)
    d.js("() => document.querySelector('#fSkills')?.scrollIntoView({ behavior: 'smooth', block: 'center' })")
    d.wait(1.0)
    d.mark("skills", "start")
    d.zoom("#fSkills", 1.4, 900, pad=20)
    d.wait(1.2)
    d.unzoom(700)
    d.mark("skills", "end")
    d.wait_voice()
    d.click(".modal-foot .btn.grad")
    d.page.wait_for_selector(".home .greeting")
    d.say("build3")
    d.wait(0.8)
    d.zoom(".home-inner", 1.3, 900, pad=30)
    d.wait_voice()
    d.unzoom()


def samples(d):
    page = d.page
    chapter_card(d, "samples")
    go(d, "samples")
    d.say("samples1")
    d.zoom(".card-grid", 1.2, 900, pad=20)
    for i in range(page.locator(".card-grid .sample-card").count()):
        d.hover(page.locator(".card-grid .sample-card").nth(i), 550)
        d.wait(0.6)
    d.wait_voice()
    d.unzoom(600)
    d.say("samples2")
    d.click('[data-install-demo="crm"]')
    page.wait_for_selector(".demo-banner")
    d.wait(1.0)
    d.zoom(".demo-banner", 1.45, 900, pad=30)
    d.wait(1.6)
    d.unzoom(600)
    d.click(".demo-banner [data-open-drawer]")
    d.wait(1.0)
    d.zoom("#filesDrawer", 1.35, 900)
    d.wait_voice()
    d.unzoom(600)
    d.click("[data-close-drawer]")
    d.wait(0.4)


def skills(d):
    page = d.page
    chapter_card(d, "skills")
    go(d, "assistants")
    d.say("skills1")
    d.reveal(".skill-chips", "center", 0.6)
    d.zoom(".page-inner", 1.25, 900, pad=10)
    d.hover(".skill-chip", 600)
    d.wait(1.0)
    d.unzoom(600)
    d.click('[data-assistant-menu="schedule-analyst"]')
    d.wait(0.5)
    d.click('.menu-item:has-text("Customize")')
    page.wait_for_selector("#fSkills", timeout=30000)
    d.js("() => document.querySelector('#fSkills')?.scrollIntoView({ behavior: 'smooth', block: 'center' })")
    d.wait(1.0)
    d.zoom("#fSkills", 1.4, 900, pad=20)
    d.wait_voice()
    d.unzoom(600)
    wt.close_modal(d)

    d.click("#newChatBtn")
    d.wait(0.6)
    d.click("#input", 500)
    d.type(ASK_LATE, 0.03)
    d.say("skills2")
    d.type("/Contoso", 0.09)
    page.wait_for_selector(".mention-menu .menu-item", timeout=15000)
    d.wait(0.5)
    d.zoom(".composer", 1.5, 800, pad=120)
    d.wait(0.8)
    d.key("Enter")
    d.wait(0.6)
    d.unzoom(600)
    before = d.replies()
    d.key("Enter")
    d.wait(1.6)
    if d.exists(".msg.assistant:last-child .steps"):
        d.js("() => document.querySelector('.msg.assistant:last-child .steps-head')?.click()")
        d.zoom(".msg.assistant:last-child .steps", 1.4, 800, pad=40)  # the tools it used, not the answer
    d.wait_reply(before)
    d.wait_voice()
    d.unzoom(600)
    hold_answer(d, 3.0)

    d.say("skills3")
    d.click("#accessPill")
    d.wait(0.6)
    d.zoom(".menu", 1.6, 800, pad=30)
    d.wait_voice()
    d.unzoom(600)
    d.key("Escape")
    d.wait(0.4)

    d.click("#newChatBtn")
    d.wait(0.8)
    d.click('.demo-actions [data-recipe="plan-update-progress"]')
    d.wait(1.0)
    d.click('.modal [data-field="status"]', 500)
    d.type("2026-10-30")
    before = d.replies()
    d.click(".modal-foot .btn.grad")
    d.say("skills4")
    d.wait_reply(before)
    d.stamp("Update the project plan")
    d.reveal(".msg.assistant:last-child .file-cards", "center", 0.9)
    d.zoom(".msg.assistant:last-child .file-cards", 1.8, 900, pad=40)
    d.wait(0.6)
    d.unzoom(500)
    d.click(".msg.assistant:last-child [data-diff-file]")
    page.wait_for_selector(".modal .diff-table, .modal:has-text('File changes')", timeout=30000)
    d.wait(2.4)
    d.wait_voice()
    d.click('.modal-foot button:has-text("Done")')
    d.wait(0.4)


def prompts(d):
    page = d.page
    chapter_card(d, "prompts")
    go(d, "prompts")
    d.say("prompts1")
    d.zoom(".page-inner", 1.2, 900, pad=10)
    sections = page.locator("[data-lab-section]")
    for i in range(min(3, sections.count())):
        d.click(sections.nth(i), 500)
        d.wait(0.6)
    d.unzoom(600)
    d.hover("[data-qp-new]", 600)
    d.wait_voice()
    go(d, "recipes")
    d.say("prompts2")
    d.zoom(".tabs", 1.5, 900, pad=40)
    for tab in ["Project plans", "Quality engineering", "Security", "Data"]:
        if d.exists(f'[data-tab="{tab}"]'):
            d.click(f'[data-tab="{tab}"]', 500)
            d.wait(0.6)
    d.click('[data-tab="Project plans"]', 500)
    d.unzoom(600)
    d.click('.recipe-grid [data-recipe="plan-health-check"]')
    d.wait(1.0)
    d.zoom(".modal", 1.3, 900, pad=20)
    d.wait_voice()
    d.unzoom(600)
    d.say("prompts3")
    d.click('.modal-foot button:has-text("Repeat")')
    page.wait_for_selector("#scheduleKind")
    d.wait(0.5)
    d.hover("#scheduleKind", 500)
    page.select_option("#scheduleKind", "weekly")
    d.log("click")
    d.wait(0.5)
    d.zoom(".modal:has(#scheduleKind)", 1.4, 900, pad=20)
    d.hover('#scheduleDays label:has-text("Mon")', 600)
    d.wait(0.8)
    d.unzoom(600)
    d.click('.modal-foot button:has-text("Save schedule")')
    d.wait(0.8)
    d.click('[data-tab="Scheduled"]')
    d.wait(0.6)
    d.zoom(".schedule-list", 1.5, 900, pad=60)
    d.wait_voice()
    d.unzoom(700)


def lifecycle(d):
    """The AIDLC sample, the six workflows, the editor, then CR-0142 started from a chat, on autopilot to its gate."""
    page = d.page
    chapter_card(d, "lifecycle")
    go(d, "samples")
    d.say("life1")
    d.click('[data-install-demo="aidlc"]')
    page.wait_for_selector(".demo-banner")
    wt.prepare_change_request(AIDLC)  # the change request, its requirements and the "Text reminders design" workflow
    d.wait(1.0)
    d.zoom(".demo-banner", 1.45, 900, pad=30)
    d.wait_voice()
    d.unzoom(600)

    go(d, "runs")
    page.wait_for_selector('[data-edit-pipeline="aidlc"]')
    d.say("life2")
    for name in ("Requirements to stories", "Change request triage", "Release readiness", "Architecture review to decisions", "Source to target", "Change impact to training"):
        d.hover(f".workflow-card:has-text('{name}')", 600)
        d.wait(0.7)
    d.hover('[data-copy-pipeline="aidlc"]', 600)
    d.wait_voice()

    d.say("life3")
    d.reveal(wt.tag(d, '.workflow-card:has-text("Text reminders design")', "tr-card"), "center", 0.8)
    d.click('.workflow-card:has-text("Text reminders design") button:has-text("Customize")')
    page.wait_for_selector("#pipelineName")
    d.wait(0.6)
    d.mark("workflow", "start")
    wt.zoom_left(d, "#pipelineFlow", 1.3, 900, pad=10)
    d.wait(1.4)
    d.unzoom(600)
    d.mark("workflow", "end")
    privacy = '.pipeline-stage[data-stage-id="privacy"]'
    wt.expand(d, privacy)
    d.reveal(f'{privacy} [data-stage-field="kind"]', "center", 0.8)
    wt.zoom_left(d, f'{privacy} label:has(> [data-stage-field="kind"])', 1.7, 800, pad=30)
    d.wait(0.8)
    d.unzoom(500)
    design = '.pipeline-stage[data-stage-id="design"]'
    wt.expand(d, design)
    d.reveal(f'{design} [data-stage-field="gate"]', "center", 0.8)
    wt.zoom_left(d, f'{design} label:has(> [data-stage-field="gate"])', 1.8, 800, pad=30)
    d.wait(0.8)
    d.unzoom(500)
    d.reveal(f"{design} .pipeline-requires", "center", 0.8)
    wt.zoom_left(d, f"{design} .pipeline-requires", 1.4, 800, pad=20)
    d.wait(0.8)
    d.unzoom(500)
    review = '.pipeline-stage[data-stage-id="review"]'
    wt.expand(d, review)
    d.reveal(f"{review} .pipeline-loop", "center", 0.8)
    wt.zoom_left(d, f"{review} .pipeline-loop", 1.6, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)
    d.click('.modal-foot button:has-text("Cancel")')
    page.wait_for_selector(".modal", state="detached", timeout=10000)
    d.wait(0.4)

    # Start CR-0142's triage from a chat, on autopilot (the recorded request)
    d.click("#newChatBtn")
    d.wait(0.6)
    d.say("life4")
    d.click("#input", 500)
    d.type(wt.CHAT, 0.018)
    before = d.replies()
    d.key("Enter")
    d.wait_reply(before, 600)
    page.wait_for_selector(".approval-card [data-ap-apply]", timeout=60000)
    d.reveal(".approval-card", "center", 0.8)
    d.zoom(".approval-card", 1.45, 900, pad=30)
    d.hover(".approval-card [data-ap-apply]", 600)
    d.wait_voice()
    d.unzoom(600)
    d.click(".approval-card [data-ap-apply]")
    page.locator('.approval-card a:has-text("Open the run")').wait_for(timeout=30000)
    d.wait(0.6)
    d.click('.approval-card a:has-text("Open the run")')
    page.wait_for_selector(".flow-node[data-stage]")
    rid = wt.run_id(page)
    d.wait(0.6)
    d.say("life5")
    d.zoom(".run-autopilot", 1.5, 900, pad=30)
    d.wait(1.0)
    d.unzoom(600)
    d.zoom(".flow-diagram", 1.3, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)
    d.wait_for(lambda: wt.settled(rid, "assess", ("review", "rework")), 1500)
    if wt.stage_of(rid, "assess")["status"] != "review":
        raise RuntimeError(f"Assess the change didn't reach review: {wt.stage_of(rid, 'assess')}")
    d.stamp("Assess the change request")
    page.evaluate(mv.RERENDER_RUN)
    page.wait_for_selector("[data-decision]")
    d.wait(0.6)
    d.say("life6")
    d.reveal(".run-decision", "center", 0.6)  # shown, not enlarged: the decision is the agent's, not the film's point
    d.hover(".run-decision", 600)
    d.wait(1.6)
    d.reveal(".run-facts", "center", 0.8)
    d.hover(".run-facts", 600)
    d.wait_voice()
    d.say("life7")
    d.reveal("[data-decision]", "center", 0.6)
    d.click('[data-run-action="approve"]')
    d.wait_for(lambda: wt.stage_of(rid, "arch")["status"] in ("running", "review"), 120)
    page.evaluate(mv.RERENDER_RUN)
    page.wait_for_selector('.page-inner p:has-text("Approved by")', timeout=30000)
    d.reveal(wt.tag(d, '.page-inner p:has-text("Approved by")', "approved"), "center", 0.6)
    d.wait(1.4)
    d.js("() => window.scrollTo({ top: 0, behavior: 'smooth' })")
    d.zoom(".flow-diagram", 1.3, 800, pad=20)
    d.wait(1.0)
    d.unzoom(500)
    d.click('[data-run-tab="history"]')
    page.wait_for_selector(".run-history")
    d.wait(0.6)
    d.zoom(".run-history", 1.25, 900, pad=10)
    d.wait_voice()
    d.unzoom(600)
    d.click('[data-run-tab="stages"]')
    d.wait(0.4)
    return rid


def connectors(d):
    page = d.page
    chapter_card(d, "connectors")
    d.click("#settingsBtn")
    d.wait(0.8)
    d.click("#sAdo")
    page.wait_for_selector("#adoOrg")
    d.wait(0.5)
    d.zoom(".modal", 1.3, 900, pad=20)
    d.say("conn1")
    d.click("#adoOrg", 500)
    d.type("https://dev.azure.com/contoso", 0.03)
    if d.exists('#adoAuth [data-v="pat"]:not([disabled])') and not d.exists("#adoPatRemove"):
        d.click('#adoAuth [data-v="pat"]', 500)
        d.click("#adoPatInput", 500)
        d.type("filmdemotoken0000000000000000000000000000000000", 0.008)  # the stand-in accepts anything
        d.click("#adoPatSave", 500)
        d.wait(0.8)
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
    d.unzoom(600)
    d.click('.modal-foot button:has-text("Save")')
    d.wait(0.8)

    d.click("#newChatBtn")
    d.wait(0.8)
    d.say("conn2")
    d.click("#assistantPill")
    d.wait(0.5)
    d.type("backlog")
    d.wait(0.6)
    d.click('.menu-item:has-text("Backlog Helper")')
    d.wait(0.8)
    d.click('[data-qp="starter:backlog-helper:0"]', 600)  # "How is the current sprint going?" (how-to v2)
    before = d.replies()
    d.click("#sendBtn")
    d.wait_reply(before)
    d.wait_voice()
    hold_answer(d, 3.0)

    d.click("#accessPill")
    d.wait(0.5)
    d.click('.menu-item:has-text("Create & edit files")')
    d.wait(0.6)
    d.click("#input", 500)
    d.say("conn3")
    d.type(ADO_STORY, 0.018)
    before = d.replies()
    d.key("Enter")
    d.wait_reply(before)
    page.wait_for_selector(".msg.assistant:last-child .approval-card [data-ap-apply]", timeout=60000)
    d.reveal(".msg.assistant:last-child .approval-card", "center", 0.8)
    d.mark("approval", "start")
    d.zoom(".msg.assistant:last-child .approval-card", 1.2, 900, pad=30)
    d.wait(1.2)
    d.unzoom(500)
    d.reveal(".msg.assistant:last-child [data-ap-apply]", "center", 0.8)  # a tall card puts Apply under the message box
    d.click(".msg.assistant:last-child [data-ap-apply]", 700)
    page.wait_for_selector(".msg.assistant:last-child .approval-card .ap-result", timeout=30000)
    d.reveal(".msg.assistant:last-child .approval-card .ap-result", "center", 0.6)
    d.wait(1.2)
    d.mark("approval", "end")
    d.wait_voice()

    d.click("#settingsBtn")
    d.wait(0.8)
    d.reveal("#connectionsField", "center", 0.8)
    d.zoom("#connectionsField", 1.5, 900, pad=30)
    d.say("conn4")
    d.hover("#sWorkiq", 600)
    d.wait(1.2)
    d.unzoom(600)
    d.reveal("#providerCards", "center", 0.8)
    d.zoom("#providerCards", 1.5, 900, pad=40)
    d.wait_voice()
    d.unzoom(600)
    d.click(".modal-head [data-x]")
    d.wait(0.4)


def export(d, rid):
    page = d.page
    chapter_card(d, "export")
    coach = next(c for c in api("GET", "/api/conversations") if c.get("assistantId") == "requirements-coach")
    d.click(f'.conv[data-cid="{coach["id"]}"]')
    page.wait_for_selector(".msg.assistant .msg-actions")
    d.wait(0.6)
    d.say("export1")
    d.reveal(".msg.assistant:last-child .msg-actions", "center", 0.8)
    d.click(".msg.assistant:last-child [data-save-as]", 600)
    d.wait(0.5)
    d.zoom(".menu", 1.5, 700, pad=30)
    d.wait(0.6)
    d.unzoom(400)
    d.click('.menu-item:has-text("Word document")', 500)
    page.wait_for_selector(".msg.assistant:last-child .file-card", timeout=30000)
    d.reveal(".msg.assistant:last-child .file-cards", "center", 0.8)
    d.mark("export", "start")
    d.zoom(".msg.assistant:last-child .file-cards", 1.8, 900, pad=40)
    d.wait_voice()
    d.unzoom(600)

    go(d, "assistants")
    d.say("export2")
    d.click('[data-assistant-menu="requirements-coach"]')
    d.wait(0.5)
    d.click('.menu-item:has-text("Export to Microsoft 365 Copilot")')
    page.wait_for_selector(".modal .option-cards", timeout=30000)
    d.wait(0.6)
    d.zoom(".modal", 1.3, 900, pad=20)
    d.wait(1.0)
    d.unzoom(600)
    d.mark("export", "end")
    d.click('.modal-foot button:has-text("Done")')
    d.click('[data-assistant-menu="traceability-analyst"]')
    d.wait(0.5)
    d.click('.menu-item:has-text("Use in VS Code")')
    page.wait_for_selector('.modal-foot button:has-text("Done")', timeout=30000)
    d.wait(0.6)
    d.zoom(".modal", 1.35, 900, pad=30)
    d.wait(1.0)
    d.unzoom(600)
    d.click('.modal-foot button:has-text("Done")')
    d.hover("[data-export-engineering]", 600)
    d.wait(0.6)
    go(d, "prompts")
    d.hover("[data-export-quick]", 600)
    d.wait_voice()

    go(d, "runs")
    d.click(f'[data-run="{rid}"]')
    page.wait_for_selector("[data-run-record]")
    d.wait(0.5)
    d.say("export3")
    d.click("[data-run-record]")
    page.wait_for_selector(".modal")
    d.wait(0.8)
    d.zoom(".modal", 1.3, 800, pad=20)
    d.wait(0.8)
    d.unzoom(500)
    wt.close_modal(d)
    d.hover("[data-run-gate-pack]", 600)  # enabled once a run is finished; this one still waits at its review
    d.wait_voice()


def insights(d):
    page = d.page
    chapter_card(d, "insights")
    go(d, "insights")
    page.wait_for_selector("#insightsBody table, #insightsBody .insights-empty", timeout=30000)
    d.wait(0.4)
    d.zoom("#insightsBody", 1.3, 1000, pad=20)
    d.say("ins1")
    d.wait(1.6)
    d.unzoom(600)
    if d.exists('#insightsBody .section-label'):
        label = wt.tag(d, '#insightsBody .section-label >> nth=-1', "last-label")
        d.reveal(label, "start", 0.9)
    d.wait_voice()
    d.click("#newChatBtn")
    d.wait(0.6)
    d.click("#assistantPill")
    d.wait(0.4)
    d.type("Lumen")
    d.key("Enter")
    d.wait(0.6)
    d.say("ask1")
    d.click("#input", 500)
    d.type(ASK_LUMEN, 0.03)
    before = d.replies()
    d.key("Enter")
    d.wait_reply(before)
    d.wait_voice()
    hold_answer(d, 3.5)


def close(d):
    page = d.page
    d.third(None)
    d.chapter(CHAPTERS["close"])
    page.evaluate("Film.hideCursor(true)")
    d.card('<div class="kicker rise">Always in a person\'s hands</div><h1 class="rise" style="animation-delay:.15s;font-size:68px">Agents <em>propose</em>. Lumen <em>counts</em>. People <em>decide</em>.</h1>'
           '<div class="pills rise" style="animation-delay:.5s"><span>✅ Gates wait for a person</span><span>💬 Chat only proposes</span><span>🧮 Facts counted in code</span>'
           '<span>📜 Every action recorded</span><span>🔷 Nothing written to Azure DevOps until you apply</span></div>')
    d.say("close")
    d.wait_voice(0.3)
    d.card(f'<div class="logo rise">{LOGO}</div><h1 class="rise" style="animation-delay:.2s"><em>Lumen</em></h1>'
           f'<p class="rise" style="animation-delay:.4s">The power of AI agents, made friendly for everyone on the team.</p>'
           f'<div class="pills rise" style="animation-delay:.7s"><span>🧭 Agent library</span><span>🛠️ Build your own agents</span><span>🧩 Skills for Excel, Project, Word &amp; PowerPoint</span>'
           f'<span>📦 Sample projects</span><span>💡 Prompts &amp; guided tasks</span><span>🕘 Scheduled tasks</span><span>🧬 Lifecycle workflows</span><span>🛫 Autopilot to the gate</span>'
           f'<span>🔷 Azure DevOps · Microsoft 365</span><span>🔌 Claude · Copilot</span><span>📤 Exports to Word, VS Code &amp; M365 Copilot</span></div>'
           f'<p class="rise" style="animation-delay:1s;font-size:24px">Try it yourself in your browser, nothing to install · dtomyn.github.io/CLIChat</p>')
    d.say("end")
    d.wait_voice(1.6)


def run_film(d):
    """Film every chapter in order; returns the CR-0142 triage run's id."""
    why(d)
    home(d)
    agents(d)
    build(d)
    samples(d)
    skills(d)
    prompts(d)
    rid = lifecycle(d)
    connectors(d)
    export(d, rid)
    insights(d)
    close(d)
    if d.chapters_at:
        print(f"WARNING chapter never started: {d.chapters_at}", flush=True)
    return rid


# ------------------------------------------------------------------ main
def point_pipeline_here():
    """Aim make_video's shared pipeline at this film's files. Only main() calls it, so importing this module changes nothing."""
    mv.LINES, mv.NAME, mv.VO, mv.WORK, mv.REC = LINES, NAME, VO, WORK, REC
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
    ap.add_argument("--stills", action="store_true")
    ap.add_argument("--keep-frames", action="store_true")
    ap.add_argument("--refinish", action="store_true", help="re-run only the edit from the last film's kept frames")
    ap.add_argument("--check", action="store_true", help="rehearse in replay mode and list requests the recording doesn't have")
    ap.add_argument("--headed", action="store_true")
    args = ap.parse_args()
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
    mode = "record" if args.record else "film"
    log = WORK / "server.log" if args.check else None
    server = start_server(mode, args.resume, log)  # seeds REC first if it doesn't exist
    if mode == "film" and not args.check:
        mv.STAMPS = json.loads(REC.read_text(encoding="utf-8"))
        mv.COLD_OPEN = COLD
    failed = None
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="msedge", headless=not args.headed, args=["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--force-color-profile=srgb"])
            page = browser.new_page(viewport={"width": mv.VIEW[0], "height": mv.VIEW[1]}, device_scale_factor=mv.DSF)
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.add_init_script(mv.INIT)
            page.add_init_script(path=str(FILM / "overlay.js"))
            page.goto(f"http://localhost:{PORT}/")
            page.evaluate("sessionStorage.filmHour = '10'")
            page.goto(f"http://localhost:{PORT}/")
            page.wait_for_selector(".greeting")
            page.wait_for_timeout(1500)
            d = mv.Director(page, mode == "film" and not args.check, lengths)
            cap = None
            if d.film:
                cap = mv.Capture(page)
                cap.start()
            started = time.time()
            try:
                rid = run_film(d)
            except Exception as e:
                page.screenshot(path=str(WORK / "failed.png"))  # what the screen showed when a step broke
                if not args.check:
                    raise
                failed = e
                rid = None
            if cap:
                cap.stop()
            if mode == "record" and rid:  # the architecture review autopilot started: let it finish so it is saved
                d.wait_for(lambda: wt.stage_of(rid, "arch")["status"] in ("review", "rework"), 1500)
            browser.close()
            print("errors", errors, "took", round(time.time() - started), "s", flush=True)
    finally:
        server.terminate()

    if args.check:
        found = misses(log)
        for line in found:
            print(line)
        print(f"{len(found)} request(s) not in the recording" + (f"; the rehearsal stopped at: {failed!r} (see {WORK / 'failed.png'})" if failed else ""))
        sys.exit(1 if found or failed else 0)
    if mode == "record":
        db = json.loads(REC.read_text(encoding="utf-8"))
        print("recorded runs", sum(len(v) for v in db["runs"].values()), "completes", sum(len(v) for v in db["completes"].values()))
        return
    mv.finish(cap, d.events, args)


if __name__ == "__main__":
    main()
