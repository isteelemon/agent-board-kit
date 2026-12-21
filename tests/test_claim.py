"""claim.py against a throwaway board: model and effort resolution, the Opus cap, self-claim (docs/CONTRACT.md 13).

    python -I tests/test_claim.py            (or: python -m unittest discover -s tests)

Each test builds a fresh Backlog.md board in a temp folder (`backlog init`, the kit's eight columns) and its own
config (AGENT_BOARD_CONFIG). herdr is faked: `hc_exe` points at a wrapper that answers `hc get --json <t>` from a
JSON file of terminal labels, so no real terminal is read or labelled. Needs the Backlog.md exe: $BACKLOG_EXE,
`backlog_exe` from ~/.agent-board/config.json, or `backlog` on PATH; without it the tests are skipped.
Stdlib only, Python 3.12.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
CLAIM = KIT / "board" / "tools" / "claim.py"
STATUSES = ["To Be Refined", "To Do", "Ready for Agent", "In Progress", "Agent Review", "Alex Review", "Waiting", "Done"]
READY, WORKING, WAITING = "Ready for Agent", "In Progress", "Waiting"

FAKE_HC = '''import json, os, sys
args = sys.argv[1:]
if args[:2] != ["get", "--json"] or len(args) != 3:
    sys.exit(2)
terms = json.loads(open(os.environ["FAKE_HC_TERMINALS"], encoding="utf-8").read())
if args[2] not in terms:
    print(json.dumps({"error": {"kind": "not_found", "message": "no terminal"}}), file=sys.stderr)
    sys.exit(3)
labels = dict(terms[args[2]])
app = labels.pop("_app", None)  # the terminal's app (hc get status.app); not a label
print(json.dumps({"address": args[2], "labels": labels, **({"status": {"app": app}} if app else {})}))
'''


def find_backlog() -> str | None:
    if os.environ.get("BACKLOG_EXE") and Path(os.environ["BACKLOG_EXE"]).is_file():
        return os.environ["BACKLOG_EXE"]
    cfg = Path.home() / ".agent-board" / "config.json"
    if cfg.is_file():
        exe = json.loads(cfg.read_text(encoding="utf-8")).get("backlog_exe")
        if exe and Path(exe).is_file():
            return exe
    return shutil.which("backlog")


BACKLOG = find_backlog()


@unittest.skipUnless(BACKLOG, "Backlog.md exe not found")
class ClaimModelTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="claim-test-"))
        self.board = self.tmp / "board"
        self.board.mkdir()
        self.bl("init", "--defaults", "--no-git", "--integration-mode", "none", "claimtest")
        cfg_yml = self.board / "backlog" / "config.yml"
        lines = [f"statuses: {json.dumps(STATUSES)}" if line.startswith("statuses:") else line
                 for line in cfg_yml.read_text(encoding="utf-8").splitlines()]
        cfg_yml.write_text("\n".join(lines) + "\n", encoding="utf-8")
        (self.tmp / "fake_hc.py").write_text(FAKE_HC, encoding="utf-8")
        if os.name == "nt":
            hc = self.tmp / "hc.cmd"
            hc.write_text(f'@"{sys.executable}" -I "{self.tmp / "fake_hc.py"}" %*\r\n', encoding="utf-8")
        else:
            hc = self.tmp / "hc"
            hc.write_text(f'#!/bin/sh\nexec "{sys.executable}" -I "{self.tmp / "fake_hc.py"}" "$@"\n', encoding="utf-8")
            hc.chmod(0o755)
        self.terminals_file = self.tmp / "terminals.json"
        self.terminals({})
        self.config = self.tmp / "config.json"
        self.config.write_text(json.dumps({"owner_name": "Alex", "board_dir": self.board.as_posix(),
                                           "backlog_exe": BACKLOG, "hc_exe": hc.as_posix()}), encoding="utf-8")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    # ---- helpers -------------------------------------------------------------------------------------------

    def bl(self, *args: str) -> str:
        env = dict(os.environ, BACKLOG_CWD=str(self.board))
        r = subprocess.run([BACKLOG, *args], cwd=self.board, env=env, capture_output=True, text=True,
                           encoding="utf-8", errors="replace")
        self.assertEqual(r.returncode, 0, f"backlog {args}: {r.stderr or r.stdout}")
        return r.stdout

    def terminals(self, terms: dict):
        """herdr terminals the fake hc knows: {address: {label: value}}."""
        self.terminals_file.write_text(json.dumps(terms), encoding="utf-8")

    def task(self, title: str, status: str = READY, labels: tuple = (), priority: str = "medium",
             assignee: str | None = None) -> str:
        args = ["task", "create", title, "-s", status, "--priority", priority]
        if labels:
            args += ["-l", ",".join(labels)]
        if assignee:
            args += ["-a", f"@{assignee}"]
        out = self.bl(*args)
        return next(w for w in out.replace(":", " ").split() if w.upper().startswith("TASK-")).upper()

    def claim(self, *args: str, me: str | None = None) -> subprocess.CompletedProcess:
        """Run claim.py. me: the calling terminal ($HC_TERMINAL_ID); None = the board (no terminal)."""
        env = {k: v for k, v in os.environ.items() if k not in ("HC_TERMINAL_ID", "BACKLOG_CWD")}
        env.update(AGENT_BOARD_CONFIG=str(self.config), FAKE_HC_TERMINALS=str(self.terminals_file))
        if me:
            env["HC_TERMINAL_ID"] = me
        return subprocess.run([sys.executable, "-I", str(CLAIM), *args], env=env, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=120)

    def get(self, tid: str) -> dict:
        tasks = json.loads(self.bl("task", "list", "--json"))["tasks"]
        return next(t for t in tasks if t["id"].upper() == tid)

    def assert_claimed(self, r, tid: str, model: str, effort: str):
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        lines = r.stdout.splitlines()
        self.assertTrue(lines[0].startswith(f"CLAIMED {tid} "), lines[0])
        self.assertEqual(lines[1], f"model={model} effort={effort}")
        t = self.get(tid)
        self.assertEqual(t["status"], WORKING)
        self.assertEqual([lab for lab in t["labels"] if lab.startswith("run-")], [f"run-{model}"])

    def assert_free(self, tid: str):
        t = self.get(tid)
        self.assertEqual((t["status"], t.get("assignees") or []), (READY, []))

    # ---- theme order (TASK-80) -----------------------------------------------------------------------------

    def test_theme_order_then_priority(self):
        (self.board / "themes.json").write_text(json.dumps({"themes": [
            {"key": "acme-jira", "title": "ACME", "stories": True}, {"key": "board", "title": "Board"}]}), encoding="utf-8")
        self.terminals({"w1": {"pickup": "yes"}})
        board_high = self.task("board work", labels=("theme-board",), priority="high")
        acme_low = self.task("ACME work XYZ-1", labels=("theme-acme-jira",), priority="low")
        unsorted_low = self.task("no theme", priority="low")
        self.assert_claimed(self.claim("--agent", "w1"), unsorted_low, "sonnet", "default")  # Unsorted first
        self.bl("task", "edit", unsorted_low, "-s", "Agent Review")
        self.assert_claimed(self.claim("--agent", "w1"), acme_low, "sonnet", "default")  # low ACME beats high board
        self.bl("task", "edit", acme_low, "-s", "Agent Review")
        self.assert_claimed(self.claim("--agent", "w1"), board_high, "sonnet", "default")

    def test_story_member_counts_as_stories_theme(self):
        (self.board / "themes.json").write_text(json.dumps({"themes": [
            {"key": "acme-jira", "title": "ACME", "stories": True}, {"key": "board", "title": "Board"}]}), encoding="utf-8")
        self.terminals({"w1": {"pickup": "yes"}})
        self.task("ABC-1: a story", status="To Do", labels=("jira",))
        board_high = self.task("board work", labels=("theme-board",), priority="high")
        member = self.task("work on ABC-1", priority="low")  # no label: story title key -> acme-jira, above board
        self.assert_claimed(self.claim("--agent", "w1"), member, "sonnet", "default")

    # ---- resolution ----------------------------------------------------------------------------------------

    def test_default_sonnet(self):
        tid = self.task("plain")
        self.terminals({"w1": {"pickup": "yes"}})
        r = self.claim("--agent", "w1")
        self.assert_claimed(r, tid, "sonnet", "default")
        self.assertIn("Model: sonnet, effort: default.", self.bl("task", "view", tid.lower(), "--plain"))

    def test_agent_labels(self):
        tid = self.task("plain")
        self.terminals({"w1": {"pickup": "yes", "model": "haiku", "effort": "low"}})
        self.assert_claimed(self.claim("--agent", "w1"), tid, "haiku", "low")

    def test_task_override_beats_agent(self):
        tid = self.task("override", labels=("model-opus", "effort-high"))
        self.terminals({"w1": {"pickup": "yes", "model": "haiku", "effort": "low"}})
        self.assert_claimed(self.claim("--agent", "w1", "--task", tid), tid, "opus", "high")

    def test_override_down_and_effort_only(self):
        a = self.task("down", labels=("model-haiku",))
        b = self.task("effort only", labels=("effort-medium",))
        self.terminals({"w1": {"pickup": "yes", "model": "opus", "effort": "high"},
                        "w2": {"pickup": "yes", "model": "opus"}})
        self.assert_claimed(self.claim("--agent", "w1", "--task", a), a, "haiku", "high")
        self.assert_claimed(self.claim("--agent", "w2", "--task", b), b, "opus", "medium")

    def test_unknown_terminal_uses_defaults(self):
        tid = self.task("plain", labels=("effort-low",))
        r = self.claim("--agent", "ghost")
        self.assert_claimed(r, tid, "sonnet", "low")
        self.assertIn("not readable", r.stderr)

    # ---- an agent on another app than Claude Code (TASK-91) -----------------------------------------------

    def test_other_app_own_model(self):
        self.task("holds the slot", status=WORKING, labels=("run-opus",), assignee="w9")
        tid = self.task("needs opus", labels=("model-opus", "effort-high"))
        self.terminals({"oc": {"pickup": "yes", "model": "haiku", "_app": "opencode"}, "w9": {"pickup": "yes"}})
        r = self.claim("--agent", "oc", "--task", tid)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(r.stdout.splitlines()[1], "app=opencode (own model)")
        t = self.get(tid)
        self.assertEqual(t["status"], WORKING)
        self.assertEqual([lab for lab in t["labels"] if lab.startswith("run-")], [])

    def test_other_app_self_claim_and_claude_app(self):
        a = self.task("needs opus", labels=("model-opus",), priority="high")
        b = self.task("plain", priority="low")
        self.terminals({"oc": {"pickup": "yes", "model_now": "sonnet", "_app": "opencode"},
                        "cc": {"pickup": "yes", "_app": "claude-code"}})
        r = self.claim(me="oc")  # self-claim: no model check for its own app
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertTrue(r.stdout.startswith(f"CLAIMED {a} "), r.stdout)
        self.assert_claimed(self.claim("--agent", "cc"), b, "sonnet", "default")  # Claude Code: rules as before

    # ---- the Opus cap --------------------------------------------------------------------------------------

    def test_cap_free(self):
        tid = self.task("needs opus", labels=("model-opus",))
        self.task("held on sonnet", status=WORKING, labels=("run-sonnet",), assignee="w9")
        self.terminals({"w1": {"pickup": "yes"}, "w9": {"pickup": "yes"}})
        self.assert_claimed(self.claim("--agent", "w1"), tid, "opus", "default")

    def test_cap_taken_override_waits(self):
        self.task("holds the slot", status=WORKING, labels=("run-opus",), assignee="w9")
        opus = self.task("needs opus", labels=("model-opus",), priority="high")
        plain = self.task("plain", priority="low")
        self.terminals({"w1": {"pickup": "yes"}, "w9": {"pickup": "yes"}})
        r = self.claim("--agent", "w1", "--task", opus)
        self.assertEqual(r.returncode, 3, r.stdout + r.stderr)
        self.assertIn("waits for the opus slot", r.stderr)
        self.assert_free(opus)
        self.assert_claimed(self.claim("--agent", "w1"), plain, "sonnet", "default")  # the next one, not the waiting one
        self.assert_free(opus)
        self.bl("task", "edit", plain, "-s", "Agent Review")
        r = self.claim("--agent", "w1")  # only the waiting one is left
        self.assertEqual(r.returncode, 3, r.stdout + r.stderr)
        self.assertIn("waits for the opus slot", r.stdout)
        self.assert_free(opus)

    def test_cap_taken_agent_opus_falls_back(self):
        self.task("holds the slot", status=WORKING, labels=("run-opus",), assignee="w9")
        tid = self.task("plain", labels=("effort-high",))
        self.terminals({"w1": {"pickup": "yes", "model": "opus"}, "w9": {"pickup": "yes"}})
        self.assert_claimed(self.claim("--agent", "w1"), tid, "sonnet", "high")

    def test_cap_frees_after_hand_in(self):
        held = self.task("holds the slot", status=WORKING, labels=("run-opus",), assignee="w9")
        tid = self.task("needs opus", labels=("model-opus",))
        self.terminals({"w1": {"pickup": "yes"}, "w9": {"pickup": "yes"}})
        self.assertEqual(self.claim("--agent", "w1").returncode, 3)
        self.bl("task", "edit", held, "-s", "Agent Review")  # the reviewer's round doesn't hold the slot
        self.assert_claimed(self.claim("--agent", "w1"), tid, "opus", "default")

    def test_cap_ignores_reviewer_and_manager(self):
        self.task("reviewer on opus", status=WORKING, labels=("run-opus",), assignee="rv")
        self.task("manager on opus", status=WORKING, labels=("run-opus",), assignee="mg")
        tid = self.task("needs opus", labels=("model-opus",))
        self.terminals({"w1": {"pickup": "yes"}, "rv": {"pickup": "reviewer"}, "mg": {"pickup": "manager"}})
        self.assert_claimed(self.claim("--agent", "w1"), tid, "opus", "default")

    def test_cap_counts_second_claim(self):
        a = self.task("opus one", labels=("model-opus",), priority="high")
        b = self.task("opus two", labels=("model-opus",))
        self.terminals({"w1": {"pickup": "yes"}, "w2": {"pickup": "yes"}})
        self.assert_claimed(self.claim("--agent", "w1"), a, "opus", "default")
        self.assertEqual(self.claim("--agent", "w2").returncode, 3)
        self.assert_free(b)

    # ---- self-claim ----------------------------------------------------------------------------------------

    def test_self_claim_skips_other_model(self):
        opus = self.task("needs opus", labels=("model-opus",), priority="high")
        plain = self.task("plain", priority="low")
        self.terminals({"w1": {"pickup": "yes", "model_now": "sonnet"}})
        r = self.claim("--task", opus, me="w1")
        self.assertEqual(r.returncode, 3, r.stdout + r.stderr)
        self.assertIn("runs on opus, this agent runs on sonnet", r.stderr)
        self.assert_claimed(self.claim(me="w1"), plain, "sonnet", "default")
        self.assert_free(opus)

    def test_self_claim_matching_model(self):
        self.task("plain", priority="high")
        opus = self.task("needs opus", labels=("model-opus",))
        self.terminals({"w1": {"pickup": "yes", "model": "sonnet", "model_now": "opus"}})
        self.assert_claimed(self.claim(me="w1"), opus, "opus", "default")

    def test_self_claim_without_model_now_uses_agent_label(self):
        self.task("needs sonnet", labels=("model-sonnet",), priority="high")
        tid = self.task("plain")  # resolves to the agent's haiku, which is also what it is taken to run
        self.terminals({"w1": {"pickup": "yes", "model": "haiku"}})
        self.assert_claimed(self.claim(me="w1"), tid, "haiku", "default")

    def test_self_claim_on_opus_refused_when_slot_full(self):
        self.task("holds the slot", status=WORKING, labels=("run-opus",), assignee="w9")
        tid = self.task("plain")
        self.terminals({"w1": {"pickup": "yes", "model": "opus", "model_now": "opus"}, "w9": {"pickup": "yes"}})
        r = self.claim(me="w1")  # would fall back to sonnet, but this session runs on opus
        self.assertEqual(r.returncode, 3, r.stdout + r.stderr)
        self.assert_free(tid)

    def test_board_push_ignores_model_now(self):
        tid = self.task("needs opus", labels=("model-opus",))
        self.terminals({"w1": {"pickup": "yes", "model_now": "haiku"}})
        self.assert_claimed(self.claim("--agent", "w1", me="other"), tid, "opus", "default")

    # ---- peek and release ----------------------------------------------------------------------------------

    def test_peek_changes_nothing(self):
        tid = self.task("plain", labels=("model-haiku",))
        r = self.claim("--peek")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(r.stdout.splitlines(), [f"{tid} plain", "model=haiku effort=default"])
        self.assert_free(tid)

    def test_release_drops_run_label(self):
        tid = self.task("needs opus", labels=("model-opus", "rework"))
        self.terminals({"w1": {"pickup": "yes"}})
        self.assert_claimed(self.claim("--agent", "w1"), tid, "opus", "default")
        self.assertEqual(self.claim("--agent", "w1", "--release", tid).returncode, 0)
        self.assert_free(tid)
        self.assertEqual(sorted(self.get(tid)["labels"]), ["model-opus", "released-w1", "rework"])

    # ---- release loop (TASK-83) ----------------------------------------------------------------------------

    def test_released_task_not_handed_back_to_releaser(self):
        tid = self.task("can't finish")
        self.terminals({"w1": {"pickup": "yes"}, "w2": {"pickup": "yes"}})
        self.assert_claimed(self.claim("--agent", "w1"), tid, "sonnet", "default")
        self.assertEqual(self.claim("--agent", "w1", "--release", tid).returncode, 0)
        r = self.claim("--agent", "w1")
        self.assertEqual(r.returncode, 3, r.stdout + r.stderr)
        self.assertIn(f"{tid} released by @w1", r.stdout)
        self.assert_free(tid)
        self.assert_claimed(self.claim("--agent", "w2"), tid, "sonnet", "default")  # another agent takes it

    def test_releaser_gets_the_next_task(self):
        first = self.task("released one", priority="high")
        second = self.task("other one", priority="low")
        self.terminals({"w1": {"pickup": "yes"}})
        self.assert_claimed(self.claim("--agent", "w1"), first, "sonnet", "default")
        self.claim("--agent", "w1", "--release", first)
        self.assert_claimed(self.claim("--agent", "w1"), second, "sonnet", "default")
        self.assert_free(first)

    def test_hand_out_by_name_ignores_release_mark(self):
        tid = self.task("by name")
        self.terminals({"w1": {"pickup": "yes"}})
        self.assert_claimed(self.claim("--agent", "w1"), tid, "sonnet", "default")
        self.claim("--agent", "w1", "--release", tid)
        self.assert_claimed(self.claim("--agent", "w1", "--task", tid), tid, "sonnet", "default")

    def test_release_marks_board_and_agent_release_alike(self):
        tid = self.task("two releases")
        self.terminals({"w1": {"pickup": "yes"}, "w2": {"pickup": "yes"}})
        self.assert_claimed(self.claim("--agent", "w1"), tid, "sonnet", "default")
        self.claim("--agent", "w1", "--release", tid)  # e.g. the board after a failed start
        self.assert_claimed(self.claim("--agent", "w2"), tid, "sonnet", "default")
        self.claim("--agent", "w2", "--release", tid)  # e.g. the agent itself
        self.assertEqual(self.claim("--agent", "w1").returncode, 3)
        self.assertEqual(self.claim("--agent", "w2").returncode, 3)
        self.assertEqual(sorted(lab for lab in self.get(tid)["labels"] if lab.startswith("released-")),
                         ["released-w1", "released-w2"])

    # ---- park (TASK-94) --------------------------------------------------------------------------------------

    def test_waiting_hold_blocks_all_claim_paths(self):
        waiting = self.task("awaits owner", status=WAITING, assignee="w1")
        ready = self.task("next work")
        self.terminals({"w1": {"pickup": "yes", "_app": "opencode"}})
        for args, me in [((), "w1"), (("--task", ready), "w1"),
                         (("--agent", "w1"), None), (("--agent", "w1", "--task", ready), None),
                         (("--agent", "w1", "--peek"), None)]:
            with self.subTest(args=args, me=me):
                r = self.claim(*args, me=me)
                self.assertEqual(r.returncode, 3, r.stdout + r.stderr)
                self.assertIn(f"still holds {WAITING}: {waiting}", r.stderr)
                self.assert_free(ready)
                self.assertEqual(self.get(waiting).get("assignees"), ["@w1"])

    def test_other_and_unassigned_waiting_do_not_block(self):
        self.task("other holder", status=WAITING, assignee="w2")
        self.task("parked", status=WAITING)
        ready = self.task("next work")
        self.terminals({"w1": {"pickup": "yes"}})
        self.assert_claimed(self.claim("--agent", "w1"), ready, "sonnet", "default")

    def test_multiple_waiting_holds_must_all_be_parked(self):
        first = self.task("first wait", status=WAITING, assignee="w1")
        second = self.task("second wait", status=WAITING, assignee="w1")
        ready = self.task("next work")
        self.terminals({"w1": {"pickup": "yes"}})
        self.assertEqual(self.claim("--agent", "w1", "--park", first).returncode, 0)
        self.assertEqual(self.claim("--agent", "w1").returncode, 3)
        self.assert_free(ready)
        self.assertEqual(self.claim("--agent", "w1", "--park", second).returncode, 0)
        self.assert_claimed(self.claim("--agent", "w1"), ready, "sonnet", "default")

    def test_in_progress_hold_blocks_second_claim_until_hand_in(self):
        working = self.task("current work", status=WORKING, assignee="w1")
        ready = self.task("next work")
        self.terminals({"w1": {"pickup": "yes"}})
        r = self.claim("--agent", "w1", "--task", ready)
        self.assertEqual(r.returncode, 3, r.stdout + r.stderr)
        self.assertIn(f"still holds {WORKING}: {working}", r.stderr)
        self.assert_free(ready)
        self.bl("task", "edit", working, "-s", "Agent Review")
        self.assert_claimed(self.claim("--agent", "w1"), ready, "sonnet", "default")

    def test_park_clears_assignee_keeps_waiting(self):
        tid = self.task("needs Finn", status=WAITING, assignee="w1")
        r = self.claim("--agent", "w1", "--park", tid)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn(tid, r.stdout)
        t = self.get(tid)
        self.assertEqual((t["status"], t.get("assignees") or []), (WAITING, []))
        self.assertIn(f"Parked by @w1 on", self.bl("task", "view", tid.lower(), "--plain"))

    def test_park_refuses_wrong_status(self):
        tid = self.task("not waiting", status=READY)
        r = self.claim("--agent", "w1", "--park", tid)
        self.assertEqual(r.returncode, 3, r.stdout + r.stderr)
        t = self.get(tid)
        self.assertEqual(t["status"], READY)

    def test_park_refuses_another_agents_task(self):
        tid = self.task("someone else's", status=WAITING, assignee="w2")
        r = self.claim("--agent", "w1", "--park", tid)
        self.assertEqual(r.returncode, 3, r.stdout + r.stderr)
        t = self.get(tid)
        self.assertEqual((t["status"], t.get("assignees")), (WAITING, ["@w2"]))

    def test_park_needs_agent(self):
        tid = self.task("needs Finn", status=WAITING, assignee="w1")
        r = self.claim("--park", tid)  # no --agent, no $HC_TERMINAL_ID
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        t = self.get(tid)
        self.assertEqual((t["status"], t.get("assignees")), (WAITING, ["@w1"]))

    def test_park_then_hand_out_gives_the_next_task(self):
        waiting = self.task("needs Finn", status=WAITING, assignee="w1")
        next_one = self.task("plain")
        self.terminals({"w1": {"pickup": "yes"}})
        self.claim("--agent", "w1", "--park", waiting)
        self.assert_claimed(self.claim("--agent", "w1"), next_one, "sonnet", "default")
        self.assertEqual(self.get(waiting)["status"], WAITING)


if __name__ == "__main__":
    unittest.main(verbosity=2)
