"""Lifecycle workflows, grown up: an explainer about everything lifecycle workflows gained in PRs #34 and #35, filmed from
the real app. Same pipeline and style as make_video.py and make_workflow.py.

  python film/make_workflow_tour.py --record [--resume]   Run the film once against the real AI engine (Claude Code) and
                                                         save every reply (--resume keeps what is already recorded).
  python film/make_workflow_tour.py --voice               Make the narration only and print each line's length.
  python film/make_workflow_tour.py                       Film (replaying the recording), mix and encode
                                                         film/out/lumen-workflow-tour.mp4 + .srt.
  python film/make_workflow_tour.py --stills              Film, then save a contact sheet instead of encoding.
  python film/make_workflow_tour.py --refinish            Re-run only the edit from the last film's kept frames.

The story: Dana, delivery lead on the Online Permit Renewal sample, gets change request CR-0142 (renewal reminders by
text message). She starts a Change request triage run from a chat, on autopilot; the agent decides Major and says why,
and Lumen counts the facts. Her own workflow, Text reminders design, then runs on autopilot: a design, a design review
that sends work back for a second round, and a privacy sign-off she does herself. The run's record, kept versions, run
record and gate pack follow; when the requirements change, a new version carries forward what the change doesn't reach;
and Insights shows how the workflow went. Every AI answer is a genuine Claude Code reply, recorded once and replayed.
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

FILM = mv.FILM
REC = FILM / "recordings" / "workflow-tour" / "recording.json"
BASE = FILM / ".work-workflow-tour"
WORKSPACE = BASE / "Lumen"  # identical for recording and filming: stage prompts name files relative to it
PORT = mv.PORT
api = mv.api
NAME = "lumen-workflow-tour"

# ------------------------------------------------------------------ narration
LINES = {
    "o1": "Lumen's lifecycle workflows take work from one agent to the next, with a person approving every hand off.",
    "o2": "Now they carry more of the load, explain themselves, and keep a record an auditor would be happy with. Here's what's new, through one change request.",
    "d1": "Dana is the delivery lead on the Online Permit Renewal program. Client Services wants renewal reminders sent by text message. She has to triage the change, get it designed and signed off, and show exactly how every decision was made.",
    "lib1": "First, the library. Requirements to stories is now one of six built in workflows.",
    "lib2": "Change request triage. Release readiness to hypercare. Architecture review to decisions. Source to target data mapping. And change impact to training. Each one can be copied and made your own.",
    "chat1": "Dana doesn't have to leave the chat. She asks for a change request triage run on C R zero one four two, and to let it run by itself until a gate.",
    "chat2": "The agent can't start anything on its own. It proposes the run, with the workflow, the folder, and the source file. Nothing is created until Dana clicks Apply.",
    "auto1": "The run is on autopilot. Ready stages start by themselves, and the run waits wherever a person's approval is needed. Assessing the change is one of those gates.",
    "auto2": "When it's done, the Lifecycle item in the rail shows what's waiting for her.",
    "dec1": "The Change Impact Analyst decides this is a major change, and now it says why. A text channel the platform doesn't have, a new outside supplier that needs a security and privacy review, and new consent data.",
    "facts1": "Underneath, Lumen counts facts in the output itself, in code, not by asking the A I. Requirement I Ds it never mentions, new I Ds that trace to nothing, and open questions, each pointing to its file and line.",
    "dec2": "If Dana disagreed, she'd pick another choice and give her own reason. She agrees, and approves. The decision and its reason are stamped on the document, and autopilot starts the architecture review, because the change is major.",
    "ed1": "For the design itself, Dana built her own workflow. The editor has grown.",
    "ed2": "A stage can be done by an agent, by a person, who provides a file or marks it as done, or by another workflow, run as a run of its own.",
    "ed3": "Untick needs a person's approval, and autopilot approves the stage by itself. Output checks name the headings it must have.",
    "ed4": "A review stage can send work back. If the design review decides needs changes, the design goes back for another round, up to two.",
    "ed5": "Privacy sign-off is Dana's own job, done outside Lumen. It starts from the sources, so it runs alongside the design.",
    "ed6": "Run settings, like the target release, are asked for when a run starts and filled into the instructions. And a check on the counted facts can block approval. Here, while the design leaves out a requirement.",
    "run1": "Dana starts a run for the January peak, on autopilot.",
    "run2": "The design starts straight away. The privacy sign-off waits for her, so while the agent works, she records the privacy office's sign-off, and approves it.",
    "run3": "The design has every required heading and covers every requirement, so autopilot approves it, and starts the design review.",
    "loop1": "The reviewer decides: needs changes. Consent is kept in single fields, so when a client opts out and back in, the earlier record is lost. A decision that sends work back always waits for a person.",
    "loop2": "Dana approves the review. The design goes back for round two, with the review pinned to the designer's chat, and autopilot pauses until she resumes it.",
    "loop3": "She resumes. The designer works through the findings, the reviewer accepts round two, and autopilot approves both.",
    "rec1": "Every run now keeps a record, written as it happens and never rewritten. Each start, decision, approval, and send back, with who did it. Dana, an agent, or Lumen.",
    "rec2": "Every approved version is kept, so she can compare round two of the design with round one.",
    "rec3": "Save run record writes it all to Markdown and Word. And build gate pack checks every output against the approval it was given, and lists what autopilot approved, for a person to look at.",
    "ver1": "A week later, Client Services changes one requirement. Texts must stop immediately when a client replies stop.",
    "ver2": "Start a new version compares the sources, I D by I D, and shows which approved stages the change reaches. The design and its review run again. The privacy sign-off isn't reached, so it's carried forward, and Dana still approves it.",
    "ins1": "And Insights now has a Workflows section, counted from the run records. How long each stage runs and waits for review, how often it's sent back, how many review rounds it takes, and every decision and override.",
    "close": "Through all of it, a person stays at every gate. Agents propose, Lumen counts, and people decide.",
    "end": "Lumen lifecycle workflows. More of the carrying, with a person at every gate.",
}

# ------------------------------------------------------------------ the sample's extra files (fictional)
REQS = """# Requirements: renewal reminders by text message

**Program:** Online Permit Renewal · **Change request:** CR-0142 · **Source:** Client Services workshop, 10 Nov 2026 · **Status:** Draft for design

| ID | Requirement |
|---|---|
| REQ-014 | Send a renewal reminder 60 days and 14 days before a permit expires, by email and, for clients who agreed, by text message. |
| REQ-021 | Use the client's contact preferences: email, text message, or both. |
| REQ-031 | Send a text reminder only to clients who gave a mobile number and agreed to receive texts. |
| REQ-032 | Record each client's consent to texts: when it was given, how, and the wording they agreed to. |
| REQ-033 | Clients can stop text reminders at any time by replying STOP. The stop takes effect within 24 hours. |
| REQ-034 | Write each message in the client's official language of choice, English or French, in one text message (160 characters). |
| REQ-035 | Log each text sent, without the message content, and keep the log for 2 years. |
"""
REQ_033_NEW = "| REQ-033 | Clients can stop text reminders at any time by replying STOP. The stop takes effect immediately, and the client gets one text confirming it. |"
REQS_FILE = "Requirements - Text message reminders.md"
CR_FILE = "Change request CR-0142.md"

WORKFLOW = {
    "name": "Text reminders design", "emoji": "📱",
    "inputs": [{"id": "release", "label": "Target release", "required": True, "choices": ["January peak", "Spring release"]}],
    "stages": [
        {"id": "design", "name": "Functional design", "assistantId": "functional-designer", "output": "01-functional-design.md", "gate": False,
         "requires": {"headings": ["Scope", "Requirements covered", "Open questions"]},
         "prompt": "Write a short functional design, about one page, for the change described in {{sources}}, for the {{input.release}} release. "
                   "For each requirement, say how the service meets it, and refer to it by its ID."},
        {"id": "review", "name": "Design review", "assistantId": "architecture-reviewer", "output": "02-design-review.md", "gate": False,
         "choices": ["Accept", "Needs changes"], "loops": {"choice": "Needs changes", "to": "design", "max": 2},
         "prompt": "Review the functional design in {{prev}} against the requirements in {{sources}}. Check that every requirement is covered "
                   "in enough detail to build from, especially how consent to texts is recorded and withdrawn, what is logged, and how long "
                   "it is kept. List your findings. Decide Needs changes if a requirement is missing or too vague to build from. In a later "
                   "round, check only that the earlier findings were addressed."},
        {"id": "privacy", "name": "Privacy sign-off", "kind": "person", "output": "03-privacy-sign-off.md", "after": [],
         "prompt": "Get the privacy office's sign-off for texting clients: the privacy impact assessment and the consent wording. "
                   "Then mark this stage as done, with the assessment's reference."},
    ],
    "gateCheck": {"blockOn": [{"fact": "uncoveredIds", "of": "design", "op": ">", "value": 0}]},
}
CHAT = f'Start a run of "Change request triage" named "CR-0142 text reminders" on "{CR_FILE}", and let it run automatically until a gate.'
PRIVACY_NOTE = "Privacy impact assessment PIA-2026-117 approved by the privacy office on 9 Dec 2026, with the consent wording for text reminders."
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
    api("PUT", "/api/settings", {"onboarded": True, "userName": "Dana", "workspace": str(WORKSPACE), "access": "edit", "model": "default",
                                 "theme": "light", "providerId": "claude-cli"})
    return server, install_sample()


def install_sample():
    sample = pathlib.Path(api("POST", "/api/demo/install", {"pack": "aidlc"})["path"])
    shutil.copyfile(mv.ROOT / "samples" / "workflows" / "change-triage" / CR_FILE, sample / CR_FILE)
    (sample / REQS_FILE).write_text(REQS, encoding="utf-8")
    # The run setup lists files newest first, and the stage instructions name the sources in that order: keep it fixed
    # (the change request first), or a replay asks a different question than the one recorded.
    now = time.time()
    os.utime(sample / REQS_FILE, (now - 120, now - 120))
    os.utime(sample / CR_FILE, (now - 60, now - 60))
    api("PUT", "/api/settings", {"access": "edit"})
    if not any(p["name"] == WORKFLOW["name"] for p in api("GET", "/api/pipelines")):
        wf = json.loads(json.dumps(WORKFLOW))
        if DRY:  # the stand-in engine always picks the first choice, so the rehearsal decides the review itself
            wf["stages"][1]["gate"] = True
        api("POST", "/api/pipelines", wf)
    return sample


# ------------------------------------------------------------------ helpers
LOGO = mv.LOGO
DANA = mv.DANA


def run_id(page):
    return page.evaluate("location.hash.split('run/')[1]")


def get_run(rid):
    return api("GET", f"/api/runs/{rid}")


def stage_of(rid, sid):
    return next(s for s in get_run(rid)["stages"] if s["id"] == sid)


def settled(rid, sid, states):
    s = stage_of(rid, sid)
    return s["status"] in states and not s.get("counting")


def select(d, selector, value):
    """Native drop-downs don't show in the screencast: point and click, then set the value."""
    d.click(selector, 600, 0.3)
    d.page.keyboard.press("Escape")
    d.page.locator(selector).first.select_option(value)
    d.wait(0.5 if d.film else 0.1)


def show_stage(d, sid):
    d.click(f'.flow-node[data-stage="{sid}"]', 600, 0.6)


def close_modal(d):
    d.click('.modal-head [data-x]', 600, 0.5)
    d.page.wait_for_selector(".modal", state="detached", timeout=10000)


def tag(d, selector, name):
    """Mark the element a Playwright selector (with :has-text) finds, so zoom and reveal (plain CSS) can find it."""
    d.page.locator(selector).first.evaluate("(el, n) => { el.dataset.film = n; }", name)
    return f'[data-film="{name}"]'


def zoom_left(d, selector, scale=1.5, ms=800, pad=20):
    """Zoom on an element's left part: the editor's fields span the dialog's width but their content sits on the left,
    so a centred zoom on them shows mostly empty space and cuts off the labels."""
    if not d.film:
        return
    d.js("""([sel, scale, ms, pad]) => { const el = document.querySelector(sel); if (!el) return; const r = Film.layoutRect(el);
        Film.zoom({ x: r.x - pad, y: r.y - pad, width: Math.min(r.width + pad * 2, innerWidth / scale * 0.96),
                    height: Math.min(r.height + pad * 2, innerHeight / scale * 0.96) }, scale, ms); }""", [selector, scale, ms, pad])
    d.log("whoosh", soft=True)
    d.wait(ms / 1000)


def expand(d, sel):
    if d.page.locator(f'{sel} [data-toggle-stage][aria-expanded="false"]').count():
        d.click(f"{sel} [data-toggle-stage]", 500)
        d.wait(0.4)


# ------------------------------------------------------------------ chapters
def library(d):
    page = d.page
    d.click('.nav-item[data-nav="runs"]')
    page.wait_for_selector('.workflow-card')
    d.wait(0.6)
    d.say("lib1")
    d.zoom(tag(d, ".workflow-card:has-text('Requirements to stories')", "aidlc-card"), 1.6, 900, pad=30)
    d.wait_voice()
    d.unzoom(600)
    d.say("lib2")
    for name in ("Change request triage", "Release readiness", "Architecture review to decisions", "Source to target", "Change impact to training"):
        d.hover(f".workflow-card:has-text('{name}')", 650)
        d.wait(0.9)
    d.wait_voice()


def triage(d):
    """CR-0142: a run proposed in chat, on autopilot; the agent decides Major and says why; Lumen counts the facts."""
    page = d.page
    d.click("#newChatBtn")
    d.wait(0.6)
    d.say("chat1")
    d.click("#input", 500)
    d.type(CHAT, 0.018)
    before = d.replies()
    d.key("Enter")
    d.wait_reply(before, 600)
    page.wait_for_selector(".approval-card [data-ap-apply]", timeout=60000)
    d.wait_voice()
    d.reveal(".approval-card", "center", 0.8)
    d.say("chat2")
    d.zoom(".approval-card", 1.45, 900, pad=30)
    d.wait(1.0)
    d.hover(".approval-card [data-ap-apply]", 600)
    d.wait_voice()
    d.unzoom(600)
    d.click(".approval-card [data-ap-apply]")
    link = page.locator('.approval-card a:has-text("Open the run")')
    link.wait_for(timeout=30000)
    d.wait(0.6)
    d.click('.approval-card a:has-text("Open the run")')
    page.wait_for_selector(".flow-node[data-stage]")
    rid = run_id(page)
    if DRY and not get_run(rid).get("autopilot"):
        api("POST", f"/api/runs/{rid}/autopilot", {"on": True})
    assert get_run(rid).get("autopilot"), "the proposed run isn't on autopilot"
    d.wait(0.8)
    d.say("auto1")
    d.zoom(".run-autopilot", 1.5, 900, pad=30)
    d.wait(1.2)
    d.unzoom(600)
    d.zoom(".flow-diagram", 1.3, 800, pad=20)
    d.wait_voice()
    d.unzoom(500)
    d.wait_for(lambda: settled(rid, "assess", ("review", "rework")), 1500)
    if stage_of(rid, "assess")["status"] != "review":
        raise RuntimeError(f"Assess the change didn't reach review: {stage_of(rid, 'assess')}")
    if stage_of(rid, "assess").get("decision") != "Major":
        print("NOTE: CR-0142 decision was", stage_of(rid, "assess").get("decision"), flush=True)
        if DRY:
            api("POST", f"/api/runs/{rid}/stages/assess/decide", {"decision": "Major"})
    page.evaluate(mv.RERENDER_RUN)
    page.wait_for_selector("[data-decision]")
    d.wait(0.6)
    d.say("auto2")
    d.zoom('.nav-item[data-nav="runs"]', 2.2, 800, pad=20)
    d.wait_voice()
    d.unzoom(600)
    d.say("dec1")
    d.zoom(".run-decision", 1.5, 900, pad=30)
    d.wait_voice()
    d.wait(0.6)
    d.unzoom(600)
    d.say("facts1")
    d.reveal(".run-facts", "center", 0.8)
    d.zoom(".run-facts", 1.4, 900, pad=30)
    d.wait_voice()
    d.unzoom(600)
    d.say("dec2")
    d.reveal("[data-decision]", "center", 0.6)
    d.hover("[data-decision]", 600)
    d.wait(1.2)
    d.click('[data-run-action="approve"]')
    d.wait_for(lambda: stage_of(rid, "arch")["status"] in ("running", "review"), 120)
    page.evaluate(mv.RERENDER_RUN)
    d.wait(0.8)
    d.zoom(".flow-diagram", 1.3, 800, pad=20)
    d.wait(1.0)
    d.wait_voice()
    d.unzoom(600)
    return rid


def editor(d):
    page = d.page
    d.third(None)
    d.click('.nav-item[data-nav="runs"]')
    page.wait_for_selector('.workflow-card:has-text("Text reminders design")')
    d.wait(0.5)
    d.say("ed1")
    d.reveal(tag(d, '.workflow-card:has-text("Text reminders design")', "tr-card"), "center", 0.8)
    d.click('.workflow-card:has-text("Text reminders design") button:has-text("Customize")')
    page.wait_for_selector("#pipelineName")
    d.wait(0.8)
    zoom_left(d, "#pipelineFlow", 1.3, 900, pad=10)
    d.wait_voice()
    d.unzoom(600)

    design = '.pipeline-stage[data-stage-id="design"]'
    expand(d, design)
    d.reveal(f'{design} [data-stage-field="kind"]', "center", 0.8)
    d.say("ed2")
    zoom_left(d, f'{design} label:has(> [data-stage-field="kind"])', 1.7, 800, pad=30)
    d.hover(f'{design} [data-stage-field="kind"]', 600)
    d.wait_voice()
    d.unzoom(600)
    d.say("ed3")
    d.reveal(f'{design} [data-stage-field="gate"]', "center", 0.8)
    zoom_left(d, f'{design} label:has(> [data-stage-field="gate"])', 1.8, 800, pad=30)
    d.hover(f'{design} [data-stage-field="gate"]', 600)
    d.wait(1.0)
    d.unzoom(500)
    d.reveal(f"{design} .pipeline-requires", "center", 0.8)
    zoom_left(d, f"{design} .pipeline-requires", 1.4, 800, pad=20)
    d.wait_voice()
    d.unzoom(600)
    d.click(f"{design} [data-toggle-stage]", 500)  # collapse

    review = '.pipeline-stage[data-stage-id="review"]'
    expand(d, review)
    d.say("ed4")
    d.reveal(f"{review} .pipeline-loop", "center", 0.8)
    zoom_left(d, f"{review} .pipeline-loop", 1.6, 800, pad=20)
    d.wait(1.2)
    d.unzoom(500)
    d.reveal("#pipelineFlow", "center", 0.8)
    zoom_left(d, "#pipelineFlow", 1.3, 800, pad=10)
    d.wait_voice()
    d.unzoom(600)
    d.click(f"{review} [data-toggle-stage]", 500)

    privacy = '.pipeline-stage[data-stage-id="privacy"]'
    expand(d, privacy)
    d.say("ed5")
    d.reveal(f'{privacy} [data-stage-field="kind"]', "center", 0.8)
    zoom_left(d, f'{privacy} label:has(> [data-stage-field="kind"])', 1.7, 800, pad=30)
    d.wait_voice()
    d.unzoom(600)
    d.click(f"{privacy} [data-toggle-stage]", 500)

    d.say("ed6")
    d.reveal(".pipeline-inputs", "center", 0.8)
    zoom_left(d, ".pipeline-inputs", 1.35, 800, pad=20)
    d.wait(1.6)
    d.unzoom(500)
    d.reveal(".pipeline-block", "center", 0.8)
    zoom_left(d, ".pipeline-block", 1.4, 800, pad=20)
    d.wait_voice()
    d.unzoom(600)
    d.click('.modal-foot button:has-text("Cancel")')
    page.wait_for_selector(".modal", state="detached", timeout=10000)
    d.wait(0.4)


def design_run(d):
    """Text reminders: autopilot, a person stage, a review loop that sends the design back for round two."""
    page = d.page
    d.say("run1")
    d.click('.workflow-card:has-text("Text reminders design") [data-start-pipeline]')
    page.wait_for_selector("#runName")
    d.click("#runName", 500)
    d.type("Text reminders")
    select(d, '[data-run-input="release"]', "January peak")
    for f in (CR_FILE, REQS_FILE):
        d.click(f'.file-picker label:has-text("{f}") input', 600)
        d.wait(0.3)
    d.click("label.run-autopilot-choice", 600)
    if not page.locator("#runAutopilot").is_checked():
        page.locator("#runAutopilot").check()
    d.zoom(".modal", 1.15, 800, pad=20)
    d.wait(1.0)
    d.unzoom(600)
    d.click('.modal-foot button:has-text("Create run")')
    page.wait_for_selector(".flow-node[data-stage]")
    rid = run_id(page)
    assert get_run(rid).get("autopilot"), "the run isn't on autopilot"
    d.wait(0.8)
    d.wait_voice()

    # The privacy sign-off waits for Dana while the design runs.
    d.say("run2")
    d.zoom(".flow-diagram", 1.3, 800, pad=20)
    d.wait(1.4)
    d.unzoom(500)
    show_stage(d, "privacy")
    page.wait_for_selector("#personNote")
    d.reveal("#personNote", "center", 0.6)
    d.click("#personNote", 500)
    d.type(PRIVACY_NOTE, 0.012)
    d.click("[data-person-done]")
    d.wait_for(lambda: settled(rid, "privacy", ("review",)), 60)
    page.evaluate(mv.RERENDER_RUN)
    d.wait(0.6)
    d.click('[data-run-action="approve"]')
    d.wait_for(lambda: stage_of(rid, "privacy")["status"] == "approved", 60)
    d.wait(0.6)
    d.wait_voice()

    # The design: approved by autopilot (no gate, headings present, nothing uncovered), then the review starts.
    show_stage(d, "design")
    d.wait_for(lambda: stage_of(rid, "design")["status"] == "approved" or settled(rid, "design", ("rework",)) or
               (settled(rid, "design", ("review",)) and "design" in (get_run(rid).get("waitingForYou") or [])), 1500)
    s = stage_of(rid, "design")
    if DRY and s["status"] == "review":  # the stand-in engine's output has none of the required headings
        api("POST", f"/api/runs/{rid}/stages/design/approve", {"overrideReason": "Rehearsal"})
        s = stage_of(rid, "design")
    if s["status"] != "approved":
        raise RuntimeError(f"Autopilot didn't approve the design: {s.get('status')} {get_run(rid).get('autopilotWhy')} {s.get('facts', {}).get('checks')}")
    page.evaluate(mv.RERENDER_RUN)
    d.wait(0.8)
    d.say("run3")
    d.reveal(".run-facts", "center", 0.6)
    d.zoom(".run-facts", 1.35, 900, pad=30)
    d.wait_voice()
    d.unzoom(600)

    # Round 1 of the review: it sends work back, and waits for Dana.
    d.wait_for(lambda: settled(rid, "review", ("review", "rework")), 1500)
    r = stage_of(rid, "review")
    if r["status"] != "review" or r.get("decision") != "Needs changes":
        if DRY and r["status"] == "review":
            api("POST", f"/api/runs/{rid}/stages/review/decide", {"decision": "Needs changes"})
        else:
            raise RuntimeError(f"The review didn't ask for changes in round 1: {r.get('status')} {r.get('decision')} {r.get('decisionReason')}")
    show_stage(d, "review")
    page.wait_for_selector("[data-decision]")
    d.wait(0.6)
    d.say("loop1")
    d.zoom(".page-inner", 1.2, 900, pad=10)
    d.wait(0.6)
    d.unzoom(500)
    d.zoom(".run-decision", 1.5, 900, pad=30)
    d.wait_voice()
    d.wait(0.6)
    d.unzoom(600)
    d.say("loop2")
    d.click('[data-run-action="approve"]')
    d.wait_for(lambda: stage_of(rid, "design")["status"] == "rework", 60)
    show_stage(d, "design")
    d.wait(0.6)
    d.zoom(".page-inner", 1.2, 900, pad=10)
    d.wait(1.6)
    d.unzoom(600)
    d.wait_voice()

    # Round 2: Resume; the designer addresses the findings and the reviewer accepts.
    d.say("loop3")
    d.click('[data-autopilot="on"]')
    d.wait_for(lambda: stage_of(rid, "design")["status"] in ("running", "review", "approved"), 120)
    d.wait(1.0)
    def round_two_done():
        run_now = get_run(rid)
        st = {x["id"]: x for x in run_now["stages"]}
        dz, rv, waiting = st["design"], st["review"], run_now.get("waitingForYou") or []
        if dz.get("round", 1) < 2:
            return False
        if DRY and dz["status"] == "review" and not dz.get("counting") and "design" in waiting:
            api("POST", f"/api/runs/{rid}/stages/design/approve", {"overrideReason": "Rehearsal"})
            return False
        if dz["status"] == "rework" and dz.get("error"):
            raise RuntimeError(f"Round 2 of the design failed: {dz.get('error')}")
        return dz["status"] == "approved" and (rv["status"] == "approved" or (rv["status"] == "review" and not rv.get("counting") and "review" in waiting))
    d.wait_for(round_two_done, 1800)
    r = stage_of(rid, "review")
    if r["status"] != "approved":
        if DRY and r["status"] == "review":
            api("POST", f"/api/runs/{rid}/stages/review/decide", {"decision": "Accept"})
            api("POST", f"/api/runs/{rid}/stages/review/approve", {})
        else:
            raise RuntimeError(f"The review didn't accept round 2: {r.get('status')} {r.get('decision')} {r.get('decisionReason')}")
    show_stage(d, "review")
    d.wait(0.6)
    d.zoom(".flow-diagram", 1.3, 800, pad=20)
    d.wait(1.0)
    d.unzoom(500)
    d.zoom(".page-inner", 1.2, 900, pad=10)
    d.wait_voice()
    d.unzoom(600)
    return rid


def record_chapter(d, rid):
    page = d.page
    d.click('[data-run-tab="history"]')
    page.wait_for_selector(".run-history")
    d.wait(0.6)
    d.say("rec1")
    d.zoom(".run-history", 1.25, 900, pad=10)
    d.wait(1.0)
    d.unzoom(500)
    d.reveal(".run-history section:nth-of-type(2)", "start", 1.0)
    d.wait_voice()
    d.say("rec2")
    d.click("[data-compare-stage]")
    page.wait_for_selector(".modal")
    d.wait(0.8)
    d.zoom(".modal", 1.15, 900, pad=10)
    d.wait_voice()
    d.wait(0.6)
    d.unzoom(600)
    close_modal(d)
    d.say("rec3")
    d.click("[data-run-record]")
    page.wait_for_selector(".modal")
    d.wait(1.0)
    d.zoom(".modal", 1.3, 800, pad=20)
    d.wait(1.0)
    d.unzoom(500)
    close_modal(d)
    d.click("[data-run-gate-pack]")
    page.wait_for_selector(".modal", timeout=60000)
    d.wait(1.0)
    d.zoom(".modal", 1.15, 900, pad=10)
    d.wait_voice()
    d.wait(0.4)
    d.unzoom(600)
    close_modal(d)
    d.click('[data-run-tab="stages"]')
    d.wait(0.6)


def new_version(d, rid, sample):
    page = d.page
    reqs = sample / REQS_FILE
    text = reqs.read_text(encoding="utf-8")
    line = next(x for x in text.splitlines() if x.startswith("| REQ-033 |"))
    reqs.write_text(text.replace(line, REQ_033_NEW), encoding="utf-8")
    d.say("ver1")
    d.wait_voice()
    d.say("ver2")
    d.click("[data-run-rebaseline]")
    page.wait_for_selector('.modal-foot button:has-text("See the impact")')
    d.wait(0.8)
    d.click('.modal-foot button:has-text("See the impact")')
    page.wait_for_selector(".run-impact-table")
    d.wait(1.0)
    d.zoom(".run-impact", 1.6, 900, pad=20)
    d.wait(1.6)
    d.unzoom(500)
    d.zoom(".run-impact-table", 1.3, 900, pad=20)
    d.wait(2.4)
    d.unzoom(600)
    d.click('.modal-foot button:has-text("Create Text reminders v2")')
    page.wait_for_function("old => location.hash.includes('run/') && !location.hash.includes(old)", arg=rid, timeout=30000)
    page.wait_for_selector(".flow-node[data-stage]")
    rid2 = run_id(page)
    assert stage_of(rid2, "privacy").get("carriedFrom"), stage_of(rid2, "privacy")
    d.wait(0.8)
    show_stage(d, "privacy")
    d.zoom(".page-inner", 1.2, 900, pad=10)
    d.wait_voice()
    d.wait(0.6)
    d.unzoom(600)
    return rid2


def insights(d):
    page = d.page
    d.click('.nav-item[data-nav="insights"]')
    page.wait_for_selector("#insightsBody table, #insightsBody .insights-empty", timeout=30000)
    d.wait(0.8)
    d.say("ins1")
    label = tag(d, '#insightsBody .section-label:has-text("Workflows")', "wf-label")
    d.reveal(label, "start", 1.0)
    d.wait(0.8)
    d.zoom(f"{label} + *", 1.25, 900, pad=20)
    d.wait_voice()
    d.wait(0.6)
    d.unzoom(600)


def run(d, sample):
    page = d.page
    page.evaluate("Film.hideCursor(true)")
    pills = '<span>📚 Six built-in workflows</span><span>💬 Start from chat</span><span>🛫 Autopilot to the gate</span><span>🔁 Review loops</span><span>🧾 A full run record</span>'
    d.card(f'<div class="logo rise">{LOGO}</div><div class="kicker rise" style="animation-delay:.15s">Lumen lifecycle workflows</div>'
           f'<h1 class="rise" style="animation-delay:.25s">More of the carrying, <em>a person at every gate</em></h1>'
           f'<div class="pills rise" style="animation-delay:.6s">{pills}</div>', hold=1.0)
    d.say("o1")
    d.wait_voice(0.2)
    d.say("o2")
    d.wait_voice(0.3)
    d.card(mv.persona_card(*DANA, "Dana", "Delivery lead · Online Permit Renewal", "Text message reminders: triaged, designed, signed off, and auditable"))
    d.say("d1")
    d.wait_voice(0.2)
    d.uncard(800)
    d.third(mv.third_html(*DANA, "Dana", "Delivery lead"))
    page.evaluate("Film.hideCursor(false)")
    chapter = lambda name: print(f"[{time.strftime('%H:%M:%S')}] {name}", flush=True)
    chapter("library")
    library(d)
    chapter("triage")
    triage(d)
    chapter("editor")
    editor(d)
    chapter("design run")
    rid = design_run(d)
    chapter("run record")
    record_chapter(d, rid)
    chapter("new version")
    new_version(d, rid, sample)
    chapter("insights")
    insights(d)

    d.third(None)
    page.evaluate("Film.hideCursor(true)")
    d.card('<div class="kicker rise">Always in a person\'s hands</div><h1 class="rise" style="animation-delay:.15s;font-size:68px">Agents <em>propose</em>. Lumen <em>counts</em>. People <em>decide</em>.</h1>'
           '<div class="pills rise" style="animation-delay:.5s"><span>✅ Gates wait for a person</span><span>💬 Chat only proposes</span><span>🧮 Facts counted in code</span>'
           '<span>📜 Every action recorded</span><span>📦 Gate packs checked against approvals</span></div>')
    d.say("close")
    d.wait_voice(0.3)
    d.card(f'<div class="logo rise">{LOGO}</div><h1 class="rise" style="animation-delay:.2s"><em>Lumen</em></h1>'
           f'<p class="rise" style="animation-delay:.4s">Lifecycle workflows · more of the carrying, with a person at every gate</p>'
           f'<div class="pills rise" style="animation-delay:.7s">{pills}</div>')
    d.say("end")
    d.wait_voice(1.8)

    if not d.film:  # recording: let the stages still running finish, so their replies are saved
        pass
    return rid


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--record", action="store_true")
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--voice", action="store_true")
    ap.add_argument("--stills", action="store_true")
    ap.add_argument("--keep-frames", action="store_true")
    ap.add_argument("--refinish", action="store_true", help="re-run only the edit (trim, audio, encode) from the last film's kept frames")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--dry", action="store_true", help="rehearse the choreography (no narration, no capture) on the lumen-scratch server (:4391, stand-in engine); restart it first")
    args = ap.parse_args()

    global PORT, DRY
    mv.LINES = LINES
    mv.NAME = NAME
    mv.VO = FILM / "vo" / "workflow-tour"
    mv.WORK = BASE / "film"
    mv.WORK.mkdir(parents=True, exist_ok=True)

    if args.refinish:
        mv.make_voice()
        saved = json.loads((mv.WORK / "events.json").read_text(encoding="utf-8"))
        args.keep_frames = True
        mv.finish(type("Cap", (), {"frames": [tuple(f) for f in saved["frame_list"]]})(), saved["events"], args)
        return

    lengths = mv.make_voice() if not (args.record or args.dry) else {k: 0 for k in LINES}
    if args.voice:
        total = 0
        for k, v in lengths.items():
            total += v
            print(f"{k:6} {v:5.1f}s")
        print(f"total narration {total:.0f}s")
        return

    from playwright.sync_api import sync_playwright
    if sys.platform == "win32":  # an idle sleep mid-film freezes the screencast for as long as the machine sleeps
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)
    mode = "record" if args.record or args.dry else "film"
    if args.dry:
        DRY = True
        PORT = mv.PORT = 4391
        api("PUT", "/api/settings", {"userName": "Dana", "access": "edit"})
        sample = install_sample()
        server = None
    else:
        server, sample = start_server(mode, args.resume)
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
                rid = run(d, sample)
            except Exception:
                page.screenshot(path=str(mv.WORK / "failure.png"))
                raise
            if cap:
                cap.stop()
            if mode == "record":  # the architecture review started by autopilot in the triage run: let it finish so it is saved
                triage_run = next(r for r in api("GET", "/api/runs") if r["name"] == "CR-0142 text reminders")
                d.wait_for(lambda: stage_of(triage_run["id"], "arch")["status"] in ("review", "rework"), 1500)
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
