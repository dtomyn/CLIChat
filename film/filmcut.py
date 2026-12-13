"""Pure editing helpers for the explainer film (stdlib only)."""
import copy
import hashlib
import re

_WS = re.compile(r"\s+")


def _norm(s):
    return _WS.sub(" ", str(s)).strip()


def key_of(prompt):
    """Same as keyOf in providers/recorder.js."""
    return hashlib.sha1(_norm(prompt).encode("utf-8")).hexdigest()[:16]


def drop_prompt(rec, prompt):
    out = copy.deepcopy(rec)
    out.get("runs", {}).pop(key_of(prompt), None)
    return out


def real_seconds(rec, prefix, nth=0):
    p = _norm(prefix)
    hits = [(k, v) for k, v in rec.get("runs", {}).items() if v and _norm(v[0].get("prompt", "")).startswith(p)]
    if not hits:
        raise KeyError(f"no recorded prompt starts with {prefix!r}")
    if len({v[0].get("prompt", "") for _, v in hits}) > 1:
        raise ValueError(f"prefix {prefix!r} matches {len(hits)} recorded prompts: " + ", ".join(k for k, _ in hits))
    # Several keys whose stored prompts are identical: the prompts differ only past the stored (truncated) part, e.g. the
    # same stage in a later round. Their answers form one sequence in recording order.
    lst = [answer for _, v in hits for answer in v]
    if nth >= len(lst) or nth < -len(lst):
        raise IndexError(f"prompt {prefix!r} has {len(lst)} recorded answers, no index {nth}")
    return max(e["t"] for e in lst[nth]["events"]) / 1000


def real_label(seconds):
    if seconds < 30:
        return None
    total = int(seconds + 0.5)
    m, s = divmod(total, 60)
    if m == 0:
        return f"Real time: {s} s"
    return f"Real time: {m} min" + (f" {s} s" if s else "")


def _mark(events, mark_id, edge):
    for e in events:
        if e.get("kind") == "mark" and e.get("id") == mark_id and e.get("edge") == edge:
            return e["t"]
    raise ValueError(f"mark {mark_id!r} has no {edge} event")


def cold_open(frames, events, clips, voice_key, voice_seconds, lead=0.4):
    start = frames[0][1]
    spans = []
    for mark_id, speed in clips:
        spans.append((_mark(events, mark_id, "start"), _mark(events, mark_id, "end"), speed))
    P = max(sum((b - a) / sp for a, b, sp in spans), lead + voice_seconds + 0.5)

    prefix, new_events = [], []
    offset = 0.0
    for a, b, sp in spans:
        first = True
        for path, t in frames:
            if a <= t <= b:
                prefix.append((path, start + offset + (t - a) / sp))
                if first:
                    new_events.append({"kind": "whoosh", "soft": True, "t": start + offset})
                    first = False
        offset += (b - a) / sp
    new_events.append({"kind": "voice", "id": voice_key, "t": start + lead})

    out_frames = prefix + [(p, t + P) for p, t in frames]
    shifted = []
    for e in events:
        e2 = dict(e)
        if "t" in e2:
            e2["t"] = e2["t"] + P
        shifted.append(e2)
    out_events = sorted(shifted + new_events, key=lambda e: e["t"])
    return out_frames, out_events


def chapter_lines(events, start):
    chs = sorted((e for e in events if e.get("kind") == "chapter"), key=lambda e: e["t"])
    if len(chs) < 3:
        raise ValueError(f"YouTube needs at least 3 chapters, got {len(chs)}")
    secs = [0 if i == 0 else max(0, int(c["t"] - start)) for i, c in enumerate(chs)]
    for i in range(len(chs) - 1):
        if secs[i + 1] - secs[i] < 10:
            raise ValueError(f"chapter {chs[i]['title']!r} is shorter than 10 s")
    return [f"{s // 60}:{s % 60:02d} {c['title']}" for s, c in zip(secs, chs)]


_FORBIDDEN = [
    r"\bCLI\b", r"\bsession\b", r"\btokens?\b", r"\bplans? \d", r"\bPR\b", r"#\d+",
    r"docs/", r"\bspec\b", r"storyboard", r"design doc",
]
_FORBIDDEN_RE = re.compile("|".join(f"(?:{p})" for p in _FORBIDDEN), re.I)


def forbidden(text):
    return [m.group(0) for m in _FORBIDDEN_RE.finditer(text)]
