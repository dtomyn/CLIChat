"""Lifecycle decisions: two films and a storyboard about workflows that branch on an agent's decision (PR #32), filmed
from the real app. Same pipeline and style as make_video.py and make_howto.py.

  python film/make_workflow.py --record [--resume]    Run the how-to cut once against the real AI engine (Claude Code) and
                                                       save every stage reply (both cuts replay the same requests).
  python film/make_workflow.py --voice [--cut howto]  Make the narration only and print each line's length.
  python film/make_workflow.py --storyboard           Write film/out/lumen-workflow-decisions-storyboard.html (both cuts).
  python film/make_workflow.py [--cut explainer]      Film (replaying the recording), mix and encode
                                                       film/out/lumen-workflow-decisions.mp4 + .srt.
  python film/make_workflow.py --cut howto            The step-by-step cut: film/out/lumen-workflow-decisions-howto.mp4 + .srt.
  python film/make_workflow.py --stills [--cut ...]   Film, then save a contact sheet instead of encoding.

The story: Dana, delivery lead on the Online Permit Renewal sample, duplicates "Requirements to stories", lets the
Requirements Refiner decide whether a release needs a security review, and adds a Security review stage that runs only
on that decision. Release 1 (the BRD and PID) takes the security route; a small wording change request (CR-014, added to
the sample here) does not. Every AI answer is a genuine Claude Code reply, recorded once and replayed at a readable pace.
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

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import make_video as mv  # noqa: E402

FILM = mv.FILM
REC = FILM / "recordings" / "workflow-decisions" / "recording.json"
BASE = FILM / ".work-workflow"
WORKSPACE = BASE / "Lumen"  # identical for recording and filming: stage prompts name files relative to it
PORT = mv.PORT
api = mv.api

CUTS = {
    "explainer": {"name": "lumen-workflow-decisions", "vo": "workflow", "title": "Let the work choose the route"},
    "howto": {"name": "lumen-workflow-decisions-howto", "vo": "workflow-howto", "title": "How to add decisions to a lifecycle workflow"},
}

# ------------------------------------------------------------------ narration
EXPLAINER = {
    "x1": "Not every piece of work needs every step. A small wording change shouldn't wait for a security review. A new way to upload identity photos, absolutely should.",
    "x2": "Until now, a lifecycle workflow in Lumen ran the same stages every time. Now a stage can make a decision, and that decision chooses which stages, and so which agents, run next.",
    "x3": "Dana is the delivery lead on the Online Permit Renewal program. Her rule is simple. Anything that touches personal information, sign in, or payments gets a security review. Everything else goes straight on to design.",
    "x4": "She duplicates the built in workflow, Requirements to stories. In the first stage, she adds her rule to the instructions, and two decision choices. Needs security review, or no security review.",
    "x5": "Then she adds a Security review stage, run by the Security Control Mapper, and sets it to run only when the requirements stage decides it needs one.",
    "x6": "She moves it up beside functional design, so the two can run side by side, and has technical design wait for both. In the flow, the conditional stage is dashed, with its condition underneath.",
    "x7": "Her first run is Release 1, from the business requirements and the project definition.",
    "x8": "The Requirements Refiner does its usual work, then makes the call. Release 1 handles protected personal information, identity photos, sign in, and card payments. So the last line reads: Decision, needs security review.",
    "x9": "The Decision list shows the agent's choice. It only counts once a person approves it, and Dana can change it first if she disagrees.",
    "x10": "She agrees, and approves. Now functional design and the security review are both ready, and one click starts them side by side, each with its own agent, in its own chat.",
    "x11": "Next week, a small change request. New wording for the confirmation page, in English and French. Nothing about data, sign in, or payments.",
    "x12": "This time the agent decides: no security review, because the change only touches fixed page text. Dana approves, and the security review drops out of this run, marked not needed, with the reason. Technical design now waits only for functional design.",
    "x13": "Change your mind later? Add this stage to the run brings it back, for this run only.",
    "x14": "And it stays in a person's hands. An agent proposes, a person confirms. Nothing starts by itself. Send the deciding stage back, and its decision is cleared, so the route is chosen again.",
    "xend": "Lumen lifecycle workflows. Let the work choose the route, with a person at every gate.",
}

HOWTO = {
    "h0": "In this guide, you'll make a lifecycle stage decide something, make another stage depend on that decision, and run the workflow both ways. Six steps.",
    "t1": "Step one. Give a stage decision choices.",
    "h1a": "Start from a workflow. Dana duplicates Requirements to stories, the built in workflow, and names her copy.",
    "h1b": "Open the stage that will decide. In its instructions, tell the agent how to decide. A release needs a security review when it changes how personal information, identity documents, sign in, or payments are handled.",
    "h1c": "Then list the decision choices, one per line. Two to eight short choices. The agent ends its reply by picking one of them.",
    "t2": "Step two. Add a stage that runs only on a decision.",
    "h2a": "Add a stage. Name it, choose its agent, the Security Control Mapper, and give it an output file and instructions.",
    "h2b": "Under Runs only when, pick the deciding stage, and tick the choices that should run this one. Needs security review.",
    "h2c": "The deciding stage is now ticked and locked under Starts after. A conditional stage always waits for the decision it depends on.",
    "h2d": "Move it up, and untick functional design, so the security review starts straight after the requirements, side by side with functional design. In the flow, it's dashed, with its condition underneath.",
    "h2e": "Technical design should use the security review too. Tick functional design as well, so it waits for both. Then create the workflow.",
    "t3": "Step three. Run it, and let the agent decide.",
    "h3a": "Start a run. Release 1, from the business requirements and the project definition.",
    "h3b": "Start the first stage. Lumen asks the agent to end with one line. Decision, then its choice.",
    "h3c": "Here it is, in the stage chat. Release 1 handles protected personal information, identity photos, sign in, and card payments, so the last line reads: Decision, needs security review.",
    "h3d": "Back on the run, the Decision list shows that choice, marked chosen by the agent.",
    "t4": "Step four. Confirm the decision.",
    "h4a": "A decision only counts once a person approves the stage. A stage with choices can't be approved without one, and you can change it first if you disagree.",
    "h4b": "Dana approves. The decision says the security review is needed, so it's ready, next to functional design. Start all ready stages runs both, side by side.",
    "h4c": "Technical design waits for both approvals. Nothing ever starts by itself. A person starts every stage.",
    "t5": "Step five. When a decision rules a stage out.",
    "h5a": "A second run, for a small change request. New confirmation page wording, in English and French, and nothing else.",
    "h5b": "This time the agent decides: no security review, because the change only touches fixed page text. If you change a decision, Lumen records who set it, and the agent never replaces a person's choice.",
    "h5c": "Dana approves. The security review is now not needed, with the reason, and technical design waits only for functional design.",
    "h5d": "To override it for this run, Add this stage to the run brings it back.",
    "t6": "Step six. Send the decision back.",
    "h6a": "If the change request grows, send the deciding stage back. Its decision is cleared, and the stage it ruled out waits again, until the reworked stage decides, and someone approves.",
    "h6b": "The stage chat opens, ready for the rework.",
    "h7": "A few tips. Reword a choice in the editor, and the conditions that name it follow. Clear the choices, and Lumen asks for them back when you save. And a condition reads only the decision, never the document.",
    "hend": "Lumen lifecycle workflows. Let the work choose the route, with a person at every gate.",
}

# ------------------------------------------------------------------ storyboard: (chapter, what's on screen, narration keys)
SCENES = {
    "explainer": [
        ("Cold open", "Title card: Lumen lifecycle workflows. Pills: an agent decides · a person confirms · stages run only when needed.", ["x1", "x2"]),
        ("Dana", "Persona card: Dana, delivery lead, Online Permit Renewal. Need: a security review only when the work needs one.", ["x3"]),
        ("Build the route", "Lifecycle page → Duplicate on Requirements to stories. Workflow name typed. Stage 1 opened: the rule appended to its instructions; two Decision choices typed. Zoom on the flow.", ["x4"]),
        ("Build the route", "Add stage → name Security review, agent Security Control Mapper, output 02-security-review.md, instructions. Runs only when → Refine requirements decides… → tick Needs security review. Zoom: the locked \"(its decision)\" tick.", ["x5"]),
        ("Build the route", "Move it up twice, untick Functional design; on Technical design tick Functional design too. Zoom on the flow: dashed Security review with \"if Needs security review\", fan-out and fan-in. Create workflow.", ["x6"]),
        ("Release 1", "Start → run name Release 1, BRD and PID ticked → Create run → Start stage. The Requirements Refiner runs.", ["x7"]),
        ("Release 1", "Open stage chat: the reply streams; zoom on its last line, Decision: Needs security review.", ["x8"]),
        ("Release 1", "Back on the run: zoom on the Decision list, \"Chosen by the agent. Change it if you disagree…\"", ["x9"]),
        ("Release 1", "Approve → flow: Refine requirements approved · Needs security review; Functional design and Security review ready. Start all 2 ready stages → both running.", ["x10"]),
        ("CR-014", "Lifecycle → Start → run name CR-014 wording, the change request ticked → Create run → Start stage.", ["x11"]),
        ("CR-014", "Decision list: No security review (chosen by the agent) → Approve. Flow: Security review greyed, dashed, \"not needed\". Select it: \"Not needed in this run because the decision was No security review.\" Select Technical design: waits only for Functional design.", ["x12"]),
        ("CR-014", "Security review → Add this stage to the run → it's pending again: \"You added it back to this run.\"", ["x13"]),
        ("Wrap", "Card: three rules. An agent proposes, a person confirms · Nothing starts by itself · Send back clears the decision.", ["x14"]),
        ("End", "End card: Lumen lifecycle workflows.", ["xend"]),
    ],
    "howto": [
        ("Intro", "Title card: How to add decisions to a lifecycle workflow · six steps.", ["h0"]),
        ("1 · Decision choices", "Step card. Lifecycle → Duplicate Requirements to stories → name it. Open Stage 1; type the rule at the end of the instructions; type two Decision choices.", ["t1", "h1a", "h1b", "h1c"]),
        ("2 · A conditional stage", "Step card. Add stage → name, agent, output, instructions.", ["t2", "h2a"]),
        ("2 · A conditional stage", "Runs only when → Refine requirements decides… → tick Needs security review. Zoom on Starts after: the locked tick \"(its decision)\".", ["h2b", "h2c"]),
        ("2 · A conditional stage", "↑ ↑ ↑ to put it third; untick Functional design. Zoom on the flow: dashed, \"if Needs security review\".", ["h2d"]),
        ("2 · A conditional stage", "Technical design: tick Functional design under Starts after. Flow: fan-out and fan-in. Create workflow.", ["h2e"]),
        ("3 · Let the agent decide", "Step card. Start → Release 1, BRD + PID → Create run.", ["t3", "h3a"]),
        ("3 · Let the agent decide", "Start stage. Open stage chat: the reply, zoom on the Decision line.", ["h3b", "h3c"]),
        ("3 · Let the agent decide", "Back to the run: zoom on the Decision list, \"Chosen by the agent\".", ["h3d"]),
        ("4 · Confirm", "Step card. Zoom on Decision + Approve.", ["t4", "h4a"]),
        ("4 · Confirm", "Approve → flow updates; Start all 2 ready stages → both running.", ["h4b"]),
        ("4 · Confirm", "Select Technical design: \"Waiting for approval of Functional design, Security review.\"", ["h4c"]),
        ("5 · Ruled out", "Step card. New run CR-014 wording from the change request → Start stage.", ["t5", "h5a"]),
        ("5 · Ruled out", "Decision list: No security review, chosen by the agent.", ["h5b"]),
        ("5 · Ruled out", "Approve → Security review not needed (select it to read the reason); Technical design waits only for Functional design.", ["h5c"]),
        ("5 · Ruled out", "Hover Add this stage to the run.", ["h5d"]),
        ("6 · Send back", "Step card. Select Refine requirements → Send back. The flow: Security review waits again (pending), decision cleared.", ["t6", "h6a"]),
        ("6 · Send back", "The stage chat opens.", ["h6b"]),
        ("Tips", "Card: reword a choice and conditions follow · clear the choices and Lumen asks for them back · conditions read only the decision.", ["h7"]),
        ("End", "End card.", ["hend"]),
    ],
}

# ------------------------------------------------------------------ the sample's extra change request (fictional)
CR = """# Change request CR-014: Confirmation page wording

**Program:** Online Permit Renewal · **Raised by:** Service Design · **Date:** 2026-12-02 · **Priority:** Medium

## The change
Reword the renewal confirmation page and its help text, so applicants understand what happens next. Provide the
English and the French text (BR-006, both official languages).

- Replace the heading "Your submission has been received" with "Thank you. Your renewal request is complete."
- Add a short "What happens next" paragraph: processing takes up to 10 business days, and the current permit stays
  valid while the renewal is processed.
- Rename the help link "Click here" to "Renewal help".

## Out of scope
No change to the data collected or stored, sign-in, photo upload, payments or notifications. Static page content
only: no new fields, screens or integrations.

## Acceptance
- Communications approves the wording in English and French.
- Link text meets WCAG 2.1 AA (no "click here").
"""

REFINE_RULE = " A release needs a security review when it changes how personal information, identity documents, sign-in or payments are handled."
CHOICES = ["Needs security review", "No security review"]
SEC_PROMPT = "Review the refined requirements in {{prev}} for security and privacy: the personal information involved, the threats, and the controls the design must include."
WF_NAME = "Requirements to stories, with a security route"
DRY = False


# ------------------------------------------------------------------ server
def start_server(mode, resume=False):
    shutil.rmtree(BASE / "data", ignore_errors=True)
    shutil.rmtree(WORKSPACE, ignore_errors=True)
    WORKSPACE.mkdir(parents=True)
    env = {**os.environ, "PORT": str(PORT), "LUMEN_DATA": str(BASE / "data")}
    if mode == "record":
        if not resume:
            shutil.rmtree(REC.parent, ignore_errors=True)
        REC.parent.mkdir(parents=True, exist_ok=True)
        env["LUMEN_RECORD_RESUME"] = "1"
        env["LUMEN_RECORD"] = str(REC)
    else:
        env.update({"LUMEN_REPLAY": str(REC), "LUMEN_REPLAY_CPS": "1500", "LUMEN_REPLAY_STEP_MS": "650", "LUMEN_REPLAY_COMPLETE_MS": "1400"})
    with socket.socket() as s:
        if s.connect_ex(("127.0.0.1", PORT)) == 0:
            sys.exit(f"Port {PORT} is already in use.")
    server = subprocess.Popen(["node", "server.js"], cwd=mv.ROOT, env=env)
    for _ in range(60):
        if server.poll() is not None:
            sys.exit("The Lumen server exited during startup.")
        try:
            api("GET", "/api/status")
            break
        except Exception:
            time.sleep(0.25)
    api("PUT", "/api/settings", {"onboarded": True, "userName": "Dana", "workspace": str(WORKSPACE), "access": "read", "model": "default",
                                 "theme": "light", "providerId": "claude-cli"})
    install_sample()
    return server


def install_sample():
    sample = api("POST", "/api/demo/install", {"pack": "aidlc"})["path"]
    (pathlib.Path(sample) / "Knowledge" / "CR-014 - Confirmation page wording.md").write_text(CR, encoding="utf-8")


# ------------------------------------------------------------------ the film
LOGO = mv.LOGO
DANA = mv.DANA


class Cut:
    """Narration keys that aren't in this cut's lines are silent, so both cuts share one choreography."""
    def __init__(self, d, lines, howto):
        self.d, self.lines, self.howto = d, lines, howto

    def say(self, key):
        if key in self.lines:
            self.d.say(key)


def step(c, n, title, key):
    d = c.d
    d.third(None)
    d.card(f'<div class="stepnum rise">{n}</div><div class="kicker rise" style="animation-delay:.12s">How to</div>'
           f'<h1 class="rise" style="animation-delay:.22s"><em>{title}</em></h1>')
    d.say(key)
    d.wait_voice(0.2)
    d.uncard(700)
    d.third(f'<div class="num">{n}</div><div><b>{title}</b><span>Step {n} of 6</span></div>')


def stage_el(i):
    return f".pipeline-stage[data-stage-index=\"{i}\"]"


def run_id(page):
    return page.evaluate("location.hash.split('run/')[1]")


def stage_status(rid, sid):
    return next(s for s in api("GET", f"/api/runs/{rid}")["stages"] if s["id"] == sid)


def select(d, selector, value):
    """Native drop-downs don't show in the screencast: point and click, then set the value."""
    d.click(selector, 600, 0.3)
    d.page.keyboard.press("Escape")
    d.page.locator(selector).first.select_option(value)
    d.wait(0.5 if d.film else 0.1)


def build_workflow(c):
    d, page, how = c.d, c.d.page, c.howto
    d.click('.nav-item[data-nav="runs"]')
    page.wait_for_selector('[data-copy-pipeline="aidlc"]')
    d.wait(0.6)
    c.say("x4")
    c.say("h1a")
    d.click('[data-copy-pipeline="aidlc"]')
    page.wait_for_selector("#pipelineName")
    d.click("#pipelineName", 500)
    page.keyboard.press("Control+A")
    d.type(WF_NAME, 0.02)
    d.wait(0.4)
    d.click(f'{stage_el(0)} [data-toggle-stage]', 600)
    d.wait(0.5)
    prompt = f'{stage_el(0)} [data-stage-field="prompt"]'
    d.reveal(prompt, "center", 0.8)
    if how:
        d.wait_voice()
        c.say("h1b")
    d.click(prompt, 500)
    page.keyboard.press("Control+End")
    d.zoom(prompt, 1.5, 800, pad=40)
    d.type(REFINE_RULE, 0.014 if not how else 0.022)
    d.wait(0.4)
    d.unzoom(600)
    choices = f'{stage_el(0)} [data-stage-field="choices"]'
    d.reveal(choices, "center", 0.8)
    if how:
        d.wait_voice()
        c.say("h1c")
    d.click(choices, 500)
    d.zoom(choices, 1.6, 800, pad=40)
    d.type(CHOICES[0], 0.03)
    page.keyboard.press("Shift+Enter")
    d.log("key")
    d.type(CHOICES[1], 0.03)
    page.keyboard.press("Tab")  # commits the choices: the editor redraws with them
    d.wait(0.8)
    d.unzoom(600)
    d.click(f'{stage_el(0)} [data-toggle-stage]', 600)  # collapse it again
    d.wait(0.6)
    d.wait_voice()

    # ---- the conditional stage
    if how:
        step(c, 2, "Add a stage that runs only on a decision", "t2")
    c.say("x5")
    c.say("h2a")
    d.click("[data-add-stage]")
    d.wait(0.6)
    new_id = page.evaluate("[...document.querySelectorAll('.pipeline-stage')].pop().dataset.stageId")
    new = f'.pipeline-stage[data-stage-id="{new_id}"]'
    d.reveal(f'{new} [data-stage-field="name"]', "start", 0.8)
    d.click(f'{new} [data-stage-field="name"]', 500)
    page.keyboard.press("Control+A")
    d.type("Security review", 0.03)
    select(d, f'{new} [data-stage-field="assistantId"]', "security-control-mapper")
    d.click(f'{new} [data-stage-field="output"]', 500)
    page.keyboard.press("Control+A")
    d.type("02-security-review.md", 0.025)
    d.click(f'{new} [data-stage-field="prompt"]', 500)
    page.keyboard.press("Control+A")
    d.type(SEC_PROMPT, 0.008 if not how else 0.014)
    page.keyboard.press("Tab")
    d.wait(0.3)
    if how:
        d.wait_voice()
        c.say("h2b")
    d.reveal(f"{new} [data-when-stage]", "center", 0.8)
    select(d, f"{new} [data-when-stage]", "refine")
    d.wait(0.6)  # the editor redraws with the choices
    d.click(f'{new} [data-when-is="{CHOICES[0]}"]', 600)
    d.wait(0.5)
    d.zoom(f"{new} .pipeline-after:not(.pipeline-when)", 1.8, 900, pad=60)
    if how:
        d.wait_voice()
        c.say("h2c")
    d.hover(f'{new} [data-after="refine"]', 600)
    d.wait(1.2)
    d.wait_voice()
    d.unzoom(600)

    # Move it up to third, beside functional design, and let it start straight after the requirements.
    c.say("x6")
    c.say("h2d")
    for _ in range(3):
        d.click(f'{new} [data-move-stage="-1"]', 450, 0.35)
    sec = stage_el(2)
    if page.locator(f'{sec} [data-toggle-stage][aria-expanded="false"]').count():
        d.click(f"{sec} [data-toggle-stage]", 500)
    d.reveal(f'{sec} [data-after="functional"]', "center", 0.8)
    d.click(f'{sec} [data-after="functional"]', 600)
    d.wait(0.6)
    d.reveal("#pipelineFlow", "center", 0.8)
    d.zoom("#pipelineFlow", 1.45, 900, pad=10)
    d.wait(1.6)
    if how:
        d.wait_voice()
        d.unzoom(600)
        c.say("h2e")
    tech = stage_el(3)
    if page.locator(f'{tech} [data-toggle-stage][aria-expanded="false"]').count():
        d.click(f"{tech} [data-toggle-stage]", 500)
    d.reveal(f'{tech} [data-after="functional"]', "center", 0.8)
    d.click(f'{tech} [data-after="functional"]', 600)
    d.wait(0.6)
    d.reveal("#pipelineFlow", "center", 0.8)
    if how:
        d.zoom("#pipelineFlow", 1.45, 900, pad=10)
    d.hover('#pipelineFlow .flow-node[data-flow-id="technical"] rect', 700)
    d.wait(1.4)
    d.wait_voice()
    d.unzoom(600)
    d.click('.modal-foot button:has-text("Create workflow")')
    page.wait_for_selector('.workflow-card:has-text("security route")')
    d.wait(0.8)
    saved = next(p for p in api("GET", "/api/pipelines") if p["name"] == WF_NAME)
    st = {s["id"]: s for s in saved["stages"]}
    sec_id = saved["stages"][2]["id"]
    assert st["refine"]["choices"] == CHOICES and saved["stages"][2]["when"] == {"stage": "refine", "is": [CHOICES[0]]}, saved
    assert sorted(st["technical"].get("after", [])) == sorted(["functional", sec_id]), saved
    assert saved["stages"][2].get("after", []) == [], saved
    return saved


def new_run(c, name, sources):
    d, page = c.d, c.d.page
    d.click('.workflow-card:has-text("security route") [data-start-pipeline]')
    page.wait_for_selector("#runName")
    d.click("#runName", 500)
    d.type(name)
    for s in sources:
        d.click(f'.file-picker label:has-text("{s}") input', 600)
        d.wait(0.3)
    d.zoom(".modal", 1.2, 800, pad=20)
    d.wait(1.0)
    d.unzoom(600)
    d.click('.modal-foot button:has-text("Create run")')
    page.wait_for_selector(".flow-node[data-stage]")
    d.wait(0.6)
    return run_id(page)


def wait_stage(d, rid, sid, states=("review", "rework")):
    d.wait_for(lambda: stage_status(rid, sid)["status"] in states, 1200)


def show_stage(d, sid):
    d.click(f'.flow-node[data-stage="{sid}"]', 600, 0.6)


def run_films(c, saved):
    d, page, how = c.d, c.d.page, c.howto
    sec = saved["stages"][2]["id"]

    # ---------------- Release 1: the agent decides the review is needed
    if how:
        step(c, 3, "Run it, and let the agent decide", "t3")
    c.say("x7")
    c.say("h3a")
    rid = new_run(c, "Release 1", ["BRD - Online Permit Renewal", "PID - Online Permit Renewal"])
    d.zoom(".flow-diagram", 1.3, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)
    c.say("h3b")
    d.click('[data-run-action="start"]')
    wait_stage(d, rid, "refine")
    if stage_status(rid, "refine")["status"] != "review":
        raise RuntimeError(f"Refine requirements didn't reach review: {stage_status(rid, 'refine')}")
    d.wait_voice()
    c.say("x8")
    c.say("h3c")
    d.click("[data-open-chat]")
    page.wait_for_selector(".msg.assistant .msg-actions")
    d.wait(0.6)
    d.reveal(".msg.assistant:last-child .md > :last-child", "center", 1.0)
    d.zoom(".msg.assistant:last-child .md > :last-child", 1.7, 1000, pad=60)
    d.wait(1.4)
    d.wait_voice()
    d.unzoom(600)
    d.click('.nav-item[data-nav="runs"]')
    d.wait(0.6)
    d.click('[data-run]:has-text("Release 1")')
    page.wait_for_selector("[data-decision]")
    d.wait(0.5)
    c.say("x9")
    c.say("h3d")
    d.zoom(".run-decision", 1.6, 900, pad=30)
    d.hover("[data-decision]", 700)
    d.wait(1.0)
    d.wait_voice()
    if how:
        d.unzoom(600)
        step(c, 4, "Confirm the decision", "t4")
        c.say("h4a")
        d.zoom(".run-actions", 1.4, 800, pad=60)
        d.hover("[data-decision]", 600)
        d.wait(0.8)
        d.hover('[data-run-action="approve"]', 600)
        d.wait_voice()
    d.unzoom(600)
    c.say("x10")
    c.say("h4b")
    d.click('[data-run-action="approve"]')
    page.wait_for_selector("[data-start-ready]")
    d.wait(0.6)
    d.zoom(".flow-diagram", 1.35, 900, pad=20)
    d.wait(1.6)
    d.unzoom(600)
    d.click("[data-start-ready]")
    d.wait_for(lambda: stage_status(rid, "functional")["status"] != "pending" and stage_status(rid, sec)["status"] != "pending", 60)
    d.wait(1.0)
    if how:
        d.wait_voice()
        c.say("h4c")
        show_stage(d, "technical")
        d.zoom(".page-inner > p:last-of-type", 1.5, 800, pad=40) if d.exists(".page-inner > p:last-of-type") else None
        d.wait(1.4)
        d.unzoom(600)
    d.wait_voice()

    # ---------------- CR-014: the agent rules the review out
    if how:
        step(c, 5, "When a decision rules a stage out", "t5")
    d.click("[data-back-runs]")
    page.wait_for_selector('.workflow-card:has-text("security route")')
    d.wait(0.5)
    c.say("x11")
    c.say("h5a")
    rid2 = new_run(c, "CR-014 wording", ["CR-014 - Confirmation page wording"])
    d.click('[data-run-action="start"]')
    wait_stage(d, rid2, "refine")
    if stage_status(rid2, "refine").get("decision") != CHOICES[1]:
        print("NOTE: CR-014 decision was", stage_status(rid2, "refine").get("decision"), flush=True)
        if DRY:  # the stand-in engine always picks the first choice
            api("POST", f"/api/runs/{rid2}/stages/refine/decide", {"decision": CHOICES[1]})
    d.wait_voice()
    show_stage(d, "refine")
    page.wait_for_selector("[data-decision]")
    c.say("x12")
    c.say("h5b")
    d.zoom(".run-decision", 1.6, 900, pad=30)
    d.wait(1.6)
    if how:
        d.wait_voice()
    d.unzoom(600)
    c.say("h5c")
    d.click('[data-run-action="approve"]')
    page.wait_for_selector('.flow-node.st-skipped')
    d.wait(0.6)
    show_stage(d, sec)
    d.zoom(".page-inner", 1.25, 900, pad=10)
    d.wait(2.0)
    d.unzoom(600)
    show_stage(d, "technical")
    d.hover('.flow-node[data-stage="technical"]', 600)
    d.wait(1.2)
    d.wait_voice()
    show_stage(d, sec)
    c.say("x13")
    c.say("h5d")
    if how:
        d.zoom('[data-run-action="include"]', 1.8, 800, pad=60)
        d.hover('[data-run-action="include"]', 600)
        d.wait(1.0)
        d.wait_voice()
        d.unzoom(600)
    else:
        d.click('[data-run-action="include"]')
        page.wait_for_selector('.page-inner p:has-text("You added it back")')
        d.zoom(".page-inner", 1.25, 900, pad=10)
        d.wait(1.6)
        d.wait_voice()
        d.unzoom(600)

    # ---------------- Send back (how-to)
    if how:
        step(c, 6, "Send the decision back", "t6")
        show_stage(d, "refine")
        page.wait_for_selector('[data-run-action="rework"]')
        c.say("h6a")
        d.zoom(".flow-diagram", 1.3, 800, pad=20)
        d.wait(1.0)
        d.unzoom(500)
        d.click('[data-run-action="rework"]')
        page.wait_for_selector("#messages .msg")
        d.wait(0.6)
        d.wait_voice()
        c.say("h6b")
        d.wait(1.2)
        d.click('.nav-item[data-nav="runs"]')
        d.wait(0.6)
        d.click('[data-run]:has-text("CR-014")')
        page.wait_for_selector(".flow-node[data-stage]")
        show_stage(d, sec)
        d.zoom(".page-inner", 1.25, 900, pad=10)
        d.wait(2.2)
        d.wait_voice()
        d.unzoom(600)
        s = stage_status(rid2, sec)
        assert s["status"] == "pending", s

    if not d.film:  # recording: let the side-by-side stages finish so their replies are saved
        wait_stage(d, rid, "functional")
        wait_stage(d, rid, sec)
    return rid, rid2


def run(d, cut):
    lines = EXPLAINER if cut == "explainer" else HOWTO
    c = Cut(d, lines if d.film else {}, cut == "howto")
    page = d.page
    page.evaluate("Film.hideCursor(true)")
    pills = '<span>🤖 An agent decides</span><span>🧑‍💼 A person confirms</span><span>🔀 Stages run only when needed</span>'
    if cut == "explainer":
        d.card(f'<div class="logo rise">{LOGO}</div><div class="kicker rise" style="animation-delay:.15s">Lumen lifecycle workflows</div>'
               f'<h1 class="rise" style="animation-delay:.25s">Let the work <em>choose the route</em></h1>'
               f'<div class="pills rise" style="animation-delay:.6s">{pills}</div>', hold=1.0)
        c.say("x1")
        d.wait_voice(0.2)
        c.say("x2")
        d.wait_voice(0.3)
        d.card(mv.persona_card(*DANA, "Dana", "Delivery lead · Online Permit Renewal", "A security review only when the work needs one"))
        c.say("x3")
        d.wait_voice(0.2)
        d.uncard(800)
        d.third(mv.third_html(*DANA, "Dana", "Delivery lead"))
    else:
        d.card(f'<div class="logo rise">{LOGO}</div><div class="kicker rise" style="animation-delay:.15s">How-to guide</div>'
               f'<h1 class="rise" style="animation-delay:.25s">Add <em>decisions</em> to a lifecycle workflow</h1>'
               f'<div class="pills rise" style="animation-delay:.6s">{pills}</div>', hold=1.0)
        c.say("h0")
        d.wait_voice(0.3)
        step(c, 1, "Give a stage decision choices", "t1")
    page.evaluate("Film.hideCursor(false)")
    saved = build_workflow(c)
    run_films(c, saved)

    d.third(None)
    page.evaluate("Film.hideCursor(true)")
    if cut == "explainer":
        d.card('<div class="kicker rise">Always in a person\'s hands</div><h1 class="rise" style="animation-delay:.15s;font-size:70px">An agent <em>proposes</em>. A person <em>confirms</em>.</h1>'
               '<div class="pills rise" style="animation-delay:.5s"><span>✅ Only an approved decision counts</span><span>▶️ Nothing starts by itself</span><span>↩️ Send back clears the decision</span></div>')
        c.say("x14")
        d.wait_voice(0.3)
    else:
        d.card('<div class="kicker rise">Tips</div><h1 class="rise" style="animation-delay:.15s;font-size:66px">Decisions, <em>kept simple</em></h1>'
               '<div class="pills rise" style="animation-delay:.5s"><span>✏️ Reword a choice: conditions follow</span><span>🧹 Clear the choices: Lumen asks for them back</span>'
               '<span>🔎 Conditions read the decision, not the document</span><span>🔢 2 to 8 choices per stage</span></div>')
        c.say("h7")
        d.wait_voice(0.3)
    d.card(f'<div class="logo rise">{LOGO}</div><h1 class="rise" style="animation-delay:.2s"><em>Lumen</em></h1>'
           f'<p class="rise" style="animation-delay:.4s">Lifecycle workflows · let the work choose the route</p>'
           f'<div class="pills rise" style="animation-delay:.7s">{pills}</div>')
    c.say("xend")
    c.say("hend")
    d.wait_voice(1.8)


# ------------------------------------------------------------------ storyboard
def write_storyboard():
    rows, total = [], {}
    parts = []
    for cut in ("explainer", "howto"):
        mv.LINES = EXPLAINER if cut == "explainer" else HOWTO
        mv.VO = FILM / "vo" / CUTS[cut]["vo"]
        lengths = mv.make_voice()
        t = 0.0
        rows = []
        for i, (chapter, visual, keys) in enumerate(SCENES[cut], 1):
            dur = sum(lengths.get(k, 0) for k in keys)
            rows.append(f'<section class="scene"><div class="meta"><span class="no">{i}</span><span class="ch">{html.escape(chapter)}</span>'
                        f'<span class="tm">narration {int(t // 60)}:{int(t % 60):02d} · {dur:.0f}s</span></div><div class="grid"><div class="vis"><p class="what">{html.escape(visual)}</p></div>'
                        f'<div class="vo">{"".join(f"<p><b>{k}</b> {html.escape(mv.LINES[k])}</p>" for k in keys)}</div></div></section>')
            t += dur
        total[cut] = t
        parts.append(f'<h2 id="{cut}">{html.escape(CUTS[cut]["title"])} <span class="len">{CUTS[cut]["name"]}.mp4 · narration {int(t // 60)} min {int(t % 60)} s</span></h2>' + "\n".join(rows))
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lifecycle decisions: storyboard</title><style>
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
<h1>Lifecycle <em>decisions</em></h1>
<p class="sub">Storyboard for two films about workflows that branch on an agent's decision (Lumen PR #32) · audience: delivery leads, BAs and PMs · real app, real Claude Code replies (recorded once, replayed) · fictional sample data · generated by film/make_workflow.py --storyboard</p>
<div class="facts"><span>Persona: Dana, delivery lead, Online Permit Renewal sample</span><span>Workflow: Requirements to stories, with a security route</span>
<span>Decision on Refine requirements: Needs security review / No security review</span><span>Security review (Security Control Mapper) runs only on "Needs"</span>
<span>Release 1 (BRD + PID) → security route</span><span>CR-014 wording change → no security review</span></div>
<p class="sub"><a style="color:var(--vio)" href="#explainer">Explainer</a> ({int(total['explainer'] // 60)} min {int(total['explainer'] % 60)} s of narration) · <a style="color:var(--vio)" href="#howto">How-to</a> ({int(total['howto'] // 60)} min {int(total['howto'] % 60)} s)</p>
{"".join(parts)}
</main></body></html>"""
    out = mv.OUT / "lumen-workflow-decisions-storyboard.html"
    mv.OUT.mkdir(parents=True, exist_ok=True)
    out.write_text(page, encoding="utf-8")
    return out


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cut", choices=list(CUTS), default="explainer")
    ap.add_argument("--record", action="store_true")
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--voice", action="store_true")
    ap.add_argument("--storyboard", action="store_true")
    ap.add_argument("--stills", action="store_true")
    ap.add_argument("--keep-frames", action="store_true")
    ap.add_argument("--refinish", action="store_true", help="re-run only the edit (trim, audio, encode) from the last film's kept frames")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--dry", action="store_true", help="rehearse the choreography (no narration, no capture) on the lumen-scratch server (:4391, stand-in engine); restart it first")
    args = ap.parse_args()

    if args.storyboard:
        print("wrote", write_storyboard())
        return
    global PORT, DRY
    cut = "howto" if args.record else args.cut
    mv.LINES = EXPLAINER if cut == "explainer" else HOWTO
    mv.NAME = CUTS[cut]["name"]
    mv.VO = FILM / "vo" / CUTS[cut]["vo"]
    mv.WORK = BASE / cut
    mv.WORK.mkdir(parents=True, exist_ok=True)

    if args.refinish:
        mv.make_voice()
        saved = json.loads((mv.WORK / "events.json").read_text(encoding="utf-8"))
        args.keep_frames = True
        mv.finish(type("Cap", (), {"frames": [tuple(f) for f in saved["frame_list"]]})(), saved["events"], args)
        return

    lengths = mv.make_voice() if not (args.record or args.dry) else {k: 0 for k in mv.LINES}
    if args.voice:
        total = 0
        for k, v in lengths.items():
            total += v
            print(f"{k:6} {v:5.1f}s")
        print(f"total narration {total:.0f}s")
        return

    from playwright.sync_api import sync_playwright
    mode = "record" if args.record or args.dry else "film"
    if args.dry:
        DRY = True
        PORT = mv.PORT = 4391
        api("PUT", "/api/settings", {"userName": "Dana", "access": "read"})
        install_sample()
        server = None
    else:
        server = start_server(mode, args.resume)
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
            page.wait_for_timeout(1000)
            d = mv.Director(page, mode == "film", lengths)
            cap = None
            if mode == "film":
                cap = mv.Capture(page)
                cap.start()
            started = time.time()
            try:
                run(d, cut)
            except Exception:
                page.screenshot(path=str(mv.WORK / "failure.png"))
                raise
            if cap:
                cap.stop()
            browser.close()
            print("errors", errors, "took", round(time.time() - started), "s", flush=True)
    finally:
        if server:
            server.terminate()

    if args.dry:
        return
    if mode == "record":
        db = json.loads(REC.read_text(encoding="utf-8"))
        print("recorded runs", sum(len(v) for v in db["runs"].values()), "completes", sum(len(v) for v in db["completes"].values()))
        return
    mv.finish(cap, d.events, args)


if __name__ == "__main__":
    main()
