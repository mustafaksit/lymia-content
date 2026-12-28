#!/usr/bin/env python3
"""Renders reader-only markdown for a story (with and without quiz answer keys)."""
import json, pathlib, sys

ROOT = pathlib.Path("/Users/aksit/Documents/Ai-Projects/lymia-content-auto")
OUT = ROOT / "qa/otomasyon/kalite-denemesi-2/reviews/input"
OUT.mkdir(parents=True, exist_ok=True)

sid = sys.argv[1]
tag = sys.argv[2] if len(sys.argv) > 2 else "v1"
s = json.loads((ROOT / f"content/v2/stories/{sid}.json").read_text())
src = json.loads((ROOT / "content/v2/sources.json").read_text())["stories"].get(sid, {})

def build_md(include_answers: bool) -> str:
    lines = [
        f"# {s['title']} ({sid})",
        f"Genre: {s['genre']}",
        f"Summary: {s.get('summary', '')}",
        f"Cover scene: {s.get('coverScene', '')}",
        f"Glossed key words (A1/A2): {', '.join(src.get('keyTerms', [])[:5])}",
        "",
    ]
    for lvl in ["A1", "A2", "B1", "B2", "C1"]:
        lv = s["levels"][lvl]
        sents = [x["text"] for p in lv["paragraphs"] for x in p["sentences"]]
        wc = sum(len(x.split()) for x in sents)
        lines.append(f"## {lvl} ({len(lv['paragraphs'])} paragraphs, ~{wc} words)")
        for pi, p in enumerate(lv["paragraphs"], 1):
            lines.append(f"[P{pi}] " + " ".join(x["text"] for x in p["sentences"]))
            lines.append("")
        lines.append(f"### {lvl} Quiz")
        for qi, q in enumerate(lv["quiz"], 1):
            opts = " | ".join(f"({i}) {o}" for i, o in enumerate(q["options"]))
            if include_answers:
                lines.append(f"Q{qi}: {q['q']}  Options: {opts}  [Keyed answer: {q['answer']}]")
            else:
                lines.append(f"Q{qi}: {q['q']}  Options: {opts}")
        lines.append("")
    return "\n".join(lines)

(OUT / f"{sid}-{tag}-full.md").write_text(build_md(True))
(OUT / f"{sid}-{tag}-no-keys.md").write_text(build_md(False))
print(f"Rendered {sid}-{tag}-full.md and {sid}-{tag}-no-keys.md")
