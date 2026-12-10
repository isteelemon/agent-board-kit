"""Claude Code statusline command of board-started agents: keeps the session-limit usage in a small JSON file.

Claude Code pipes its statusLine JSON to stdin. This script writes `rate_limits` (5h and weekly used %, reset
times) to `<board_dir>/usage/usage.json`, which the office's wall clock reads, and prints one footer line.

Rules: a payload without `rate_limits` never overwrites good data; a window that is missing on its own keeps its
last value (the office treats a passed `resets_at` as "no data"); a write that fails (the office has the file
open on Windows) is skipped; the script never fails a Claude session. Stdlib only, run as `python -I`.
The output folder is `../usage/` next to this file's folder (`<board_dir>/tools/` -> `<board_dir>/usage/`);
`AGENT_BOARD_USAGE_FILE` overrides it (tests).
"""
import json
import os
import sys
import time

WINDOWS = ("five_hour", "seven_day")


def usage_path() -> str:
    env = os.environ.get("AGENT_BOARD_USAGE_FILE")
    if env:
        return env
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(os.path.dirname(here), "usage", "usage.json")


def number(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def window(raw):
    if not isinstance(raw, dict):
        return None
    pct, reset = number(raw.get("used_percentage")), number(raw.get("resets_at"))
    if pct is None or reset is None:
        return None
    return {"used_percentage": max(0.0, min(100.0, pct)), "resets_at": reset}


def merge(old, payload, now):
    """The new file content, or None when the payload carries no usage."""
    rl = payload.get("rate_limits") if isinstance(payload, dict) else None
    if not isinstance(rl, dict):
        return None
    out = {"written_at": now}
    got = False
    for k in WINDOWS:
        w = window(rl.get(k))
        if w:
            got = True
        else:
            w = window((old or {}).get(k))
        if w:
            out[k] = w
    return out if got else None


def line(payload, merged):
    parts = []
    ctx = (payload.get("context_window") or {}).get("used_percentage") if isinstance(payload, dict) else None
    if number(ctx) is not None:
        parts.append("context: %d%%" % round(ctx))  # the office's head gauge reads this
    for k, tag in (("five_hour", "5h"), ("seven_day", "7d")):
        w = (merged or {}).get(k)
        if w:
            parts.append("%s %d%%" % (tag, round(w["used_percentage"])))
    return " | ".join(parts)


def main() -> int:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
    except Exception:
        return 0
    path, now = usage_path(), time.time()
    old = None
    try:
        with open(path, encoding="utf-8") as f:
            old = json.load(f)
    except Exception:
        pass
    merged = merge(old, payload, now)
    if merged:
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            tmp = "%s.%d.tmp" % (path, os.getpid())
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(merged, f)
            os.replace(tmp, path)
        except Exception:
            try:
                os.remove(tmp)
            except Exception:
                pass
    try:
        print(line(payload, merged or old))
    except Exception:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
