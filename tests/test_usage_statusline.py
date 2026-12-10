"""Tests for board/tools/usage_statusline.py (python -I tests/test_usage_statusline.py)."""
import json, os, subprocess, sys, tempfile
from pathlib import Path

TOOL = Path(__file__).resolve().parent.parent / "board" / "tools" / "usage_statusline.py"


def run(stdin: str, path: Path) -> str:
    env = dict(os.environ, AGENT_BOARD_USAGE_FILE=str(path))
    r = subprocess.run([sys.executable, "-I", str(TOOL)], input=stdin, capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()


with tempfile.TemporaryDirectory() as d:
    p = Path(d) / "usage" / "usage.json"
    sample = {"context_window": {"used_percentage": 23},
              "rate_limits": {"five_hour": {"used_percentage": 42, "resets_at": 2000000000},
                              "seven_day": {"used_percentage": 12.5, "resets_at": 2000500000}}}
    out = run(json.dumps(sample), p)
    assert out == "context: 23% | 5h 42% | 7d 12%", out
    j = json.loads(p.read_text())
    assert j["five_hour"] == {"used_percentage": 42.0, "resets_at": 2000000000.0} and j["written_at"] > 0
    # no rate_limits: file untouched, footer still shows the old values
    before = p.read_text()
    assert run(json.dumps({"context_window": {"used_percentage": 5}}), p) == "context: 5% | 5h 42% | 7d 12%"
    assert p.read_text() == before
    # one window missing: keeps its last value
    run(json.dumps({"rate_limits": {"five_hour": {"used_percentage": 50, "resets_at": 2000000100}}}), p)
    j = json.loads(p.read_text())
    assert j["five_hour"]["used_percentage"] == 50 and j["seven_day"]["used_percentage"] == 12.5
    # garbage and empty input never fail
    assert run("not json", p) == "" and run("", p) is not None
    assert json.loads(p.read_text())["five_hour"]["used_percentage"] == 50
print("ok")
