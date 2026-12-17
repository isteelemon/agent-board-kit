"""install.py and the board statuses (TASK-116): merge_statuses() puts a missing kit status at its place in an
existing board's list, and plan_board() writes it into config.yml (flow list only; a block list only warns).

    python -I tests/test_install_statuses.py            (or: python -m unittest discover -s tests)

Stdlib only, Python 3.12.
"""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

KIT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("kit_install", KIT / "install.py")
install = importlib.util.module_from_spec(spec)
sys.modules["kit_install"] = install  # its dataclasses look their module up
spec.loader.exec_module(install)

OLD = ["To Do", "Ready for Agent", "In Progress", "Agent Review", "Alex Review", "Waiting", "Done"]
WANT = ["To Be Refined"] + OLD


class MergeStatuses(unittest.TestCase):
    def test_refine_goes_first(self):
        self.assertEqual(install.merge_statuses(OLD, WANT), WANT)

    def test_board_extras_and_order_stay(self):
        have = ["To Do", "Blocked", "Ready for Agent", "In Progress", "Agent Review", "Alex Review", "Waiting", "Done"]
        self.assertEqual(install.merge_statuses(have, WANT), ["To Be Refined"] + have)

    def test_nothing_missing(self):
        self.assertEqual(install.merge_statuses(WANT, WANT), WANT)

    def test_missing_without_a_later_kit_status_goes_last(self):
        self.assertEqual(install.merge_statuses(["Custom"], ["To Do", "Done"]), ["Custom", "To Do", "Done"])


class PlanBoard(unittest.TestCase):
    def plan_for(self, yml_text: str, raw: bytes | None = None):
        tmp = Path(tempfile.mkdtemp())
        yml = tmp / "backlog" / "config.yml"
        yml.parent.mkdir(parents=True)
        yml.write_bytes(raw if raw is not None else yml_text.encode("utf-8"))
        cfg = {"board_dir": str(tmp), "backlog_exe": "backlog",
               "statuses": dict(zip(install.STATUS_KEYS, WANT))}
        plan = install.Plan(cfg=cfg, paths=None, apply=False, test_home=True, manifest={})
        install.plan_board(plan, {}, {})
        return plan, yml

    def test_flow_list_gets_refine(self):
        plan, yml = self.plan_for('project_name: "B"\nstatuses: ' + str(OLD).replace("'", '"') + '\nlabels: []\n')
        for step in plan.steps:
            step()
        text = yml.read_text(encoding="utf-8")
        self.assertIn('statuses: ["To Be Refined", "To Do",', text)
        self.assertIn("labels: []", text)

    def test_bom_kept(self):
        body = 'statuses: ["To Do", "Ready for Agent", "In Progress", "Agent Review", "Alex Review", "Waiting", "Done"]\n'
        plan, yml = self.plan_for("", raw=b"\xef\xbb\xbf" + body.encode("utf-8"))
        for step in plan.steps:
            step()
        self.assertTrue(yml.read_bytes().startswith(b"\xef\xbb\xbfstatuses: [\"To Be Refined\""))

    def test_block_list_only_warns(self):
        plan, yml = self.plan_for("statuses:\n" + "".join(f"  - {s}\n" for s in OLD))
        self.assertEqual(plan.steps, [])
        self.assertNotIn("To Be Refined", yml.read_text(encoding="utf-8"))


class PlanFileRecord(unittest.TestCase):
    """TASK-38: an identical file the user already had is not recorded as the kit's (--uninstall would remove it)."""

    def plan(self, manifest):
        return install.Plan(cfg={}, paths=None, apply=False, test_home=True, manifest=manifest)

    def test_identical_file_not_in_record_is_not_recorded(self):
        with tempfile.TemporaryDirectory() as d:
            t = Path(d) / "f.txt"
            t.write_bytes(b"x")
            plan = self.plan({})
            install.plan_file(plan, t, b"x")
            self.assertEqual(plan.new_files, {})

    def test_identical_file_in_record_stays_recorded(self):
        with tempfile.TemporaryDirectory() as d:
            t = Path(d) / "f.txt"
            t.write_bytes(b"x")
            plan = self.plan({"files": {install.posix(t): install.sha(b"x")}})
            install.plan_file(plan, t, b"x")
            self.assertEqual(plan.new_files, {install.posix(t): install.sha(b"x")})


class HookGate(unittest.TestCase):
    """TASK-165: same gate as PlanFileRecord above, for the hook entries status_line() and plan_settings() own
    (plan_settings itself was fixed by TASK-38; this covers the pieces that still claimed a pre-existing match
    without checking the install record)."""

    CMD = 'AGENT_BOARD_PYTHON="python" bash "$HOME/.claude/hooks/board-role-rules.sh" 2>/dev/null || true'

    def paths_in(self, tmp: Path) -> "install.Paths":
        claude = tmp / ".claude"
        claude.mkdir(parents=True)
        return install.Paths(home=tmp, herdr=tmp / ".config/herdr-app", claude=claude,
                              state=tmp / ".agent-board", config=tmp / ".agent-board/config.json",
                              manifest=tmp / ".agent-board/installed.json")

    def test_matching_hook_not_in_record_is_not_recorded(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            paths = self.paths_in(tmp)
            (paths.claude / "settings.json").write_text(
                json.dumps({"hooks": {"SessionStart": [{"hooks": [{"type": "command", "command": self.CMD,
                                                                   "timeout": 10}]}]}}), encoding="utf-8")
            plan = install.Plan(cfg={}, paths=paths, apply=False, test_home=True, manifest={})
            install.plan_settings(plan, {"PYTHON": "python"}, {"VAULT": False, "AGENT_COMMS": False},
                                  {"board-role-rules.sh"})
            self.assertEqual(plan.manifest["hook_commands"], {})

    def test_matching_hook_in_record_stays_recorded(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            paths = self.paths_in(tmp)
            (paths.claude / "settings.json").write_text(
                json.dumps({"hooks": {"SessionStart": [{"hooks": [{"type": "command", "command": self.CMD,
                                                                   "timeout": 10}]}]}}), encoding="utf-8")
            plan = install.Plan(cfg={}, paths=paths, apply=False, test_home=True,
                                manifest={"hook_commands": {"SessionStart": [self.CMD]}})
            install.plan_settings(plan, {"PYTHON": "python"}, {"VAULT": False, "AGENT_COMMS": False},
                                  {"board-role-rules.sh"})
            self.assertEqual(plan.manifest["hook_commands"], {"SessionStart": [self.CMD]})

    def status_line_cmd(self, paths: "install.Paths") -> str:
        return f'node "{install.posix(paths.herdr / install.STATUSLINE)}"'

    def test_matching_status_line_not_in_record_is_not_recorded(self):
        with tempfile.TemporaryDirectory() as d:
            paths = self.paths_in(Path(d))
            cmd = self.status_line_cmd(paths)
            plan = install.Plan(cfg={}, paths=paths, apply=False, test_home=True, manifest={})
            doc = {"statusLine": {"type": "command", "command": cmd}}
            install.status_line(plan, doc)
            self.assertIsNone(plan.manifest["status_line"])

    def test_matching_status_line_in_record_stays_recorded(self):
        with tempfile.TemporaryDirectory() as d:
            paths = self.paths_in(Path(d))
            cmd = self.status_line_cmd(paths)
            plan = install.Plan(cfg={}, paths=paths, apply=False, test_home=True,
                                manifest={"status_line": cmd})
            doc = {"statusLine": {"type": "command", "command": cmd}}
            install.status_line(plan, doc)
            self.assertEqual(plan.manifest["status_line"], cmd)


if __name__ == "__main__":
    unittest.main()
