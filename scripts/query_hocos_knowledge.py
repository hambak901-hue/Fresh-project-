#!/usr/bin/env python3
"""
Targeted low-token retrieval CLI for HAMBAK HOCOS AI Staff.

Searches docs/HOCOS_KNOWLEDGE/ and export/knowledge_index.json so AI staff
can fetch only relevant sections, tables, endpoints, or env references without
loading the entire knowledge package into every prompt.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOC_DIR = ROOT / "docs" / "HOCOS_KNOWLEDGE"
INDEX_PATH = DOC_DIR / "export" / "knowledge_index.json"


def main() -> int:
    parser = argparse.ArgumentParser(description="Query HAMBAK HOCOS Knowledge Database")
    parser.add_argument("query", help="Search keyword (e.g. ipe_clearance, wallet_ledger, 2sureverify)")
    parser.add_argument("--max-hits", type=int, default=8, help="Max excerpts to return")
    parser.add_argument("--json", action="store_true", help="Output machine-readable JSON")
    args = parser.parse_args()

    q = args.query.strip()
    pat = re.compile(re.escape(q), re.I)
    hits = []

    if INDEX_PATH.is_file():
        idx = json.loads(INDEX_PATH.read_text(encoding="utf-8"))
        for t in idx.get("tables", []):
            if pat.search(t["name"]) or pat.search(t.get("domain", "")):
                hits.append({
                    "type": "table",
                    "file": "05_PRODUCTION_DATABASE_SCHEMA.md",
                    "title": f"{t['name']} ({t['domain']})",
                    "excerpt": f"~{t['est_rows']} rows, {t['cols']} columns",
                })

    for md in sorted(DOC_DIR.glob("*.md")):
        lines = md.read_text(encoding="utf-8", errors="replace").splitlines()
        cur_heading = md.stem
        for i, line in enumerate(lines):
            if line.startswith("#"):
                cur_heading = line.lstrip("#").strip()
            if pat.search(line):
                start = max(0, i - 1)
                end = min(len(lines), i + 4)
                hits.append({
                    "type": "section",
                    "file": md.name,
                    "line": i + 1,
                    "heading": cur_heading,
                    "excerpt": "\n".join(lines[start:end])[:420],
                })
                if len(hits) >= args.max_hits * 3:
                    break

    # Deduplicate by (file, heading) while preserving tables first
    seen = set()
    final = []
    for h in hits:
        key = (h["type"], h["file"], h.get("heading") or h.get("title"))
        if key in seen:
            continue
        seen.add(key)
        final.append(h)
        if len(final) >= args.max_hits:
            break

    if args.json:
        print(json.dumps({"query": q, "count": len(final), "hits": final}, indent=2))
    else:
        print(f"Found {len(final)} targeted match(es) for '{q}':\n")
        for h in final:
            if h["type"] == "table":
                print(f"[TABLE] {h['title']}  (see {h['file']}) -> {h['excerpt']}\n")
            else:
                print(f"[DOC] {h['file']}:{h['line']} — {h['heading']}\n{h['excerpt']}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
