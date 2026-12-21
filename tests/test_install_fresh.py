"""A colleague's first install into an empty profile: the questions, --apply, a second --apply, --uninstall.

    python -I tests/test_install_fresh.py

Needs the Backlog.md program (skipped without it); touches nothing outside a temp folder (--home). Stdlib only, Python 3.12.
"""
import importlib.util
import io
import json
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

KIT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("kit_install", KIT / "install.py")
install = importlib.util.module_from_spec(spec)
sys.modules["kit_install"] = install
spec.loader.exec_module(install)

USER_KEYS = {"global": {"ctrl-1": "tab.select:1"}}


@unittest.skipUnless(install.find_backlog(), "Backlog.md not installed")
class FreshInstall(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.home, ignore_errors=True)
        self.keys = self.home / ".config/herdr-app/keys.json"
        self.keys.parent.mkdir(parents=True)
        self.keys.write_text(json.dumps(USER_KEYS), encoding="utf-8")
        self.settings = self.home / ".claude/settings.json"

    def run_install(self, *args, answers=None):
        out = io.StringIO()
        given = iter(answers or [])
        with mock.patch("builtins.input", lambda _p: next(given)), mock.patch.object(sys.stdin, "isatty", lambda: True), \
                redirect_stdout(out), redirect_stderr(out):
            code = install.main(["--home", str(self.home), "--no-check", *args])
        return code, out.getvalue()

    # name, short, projects, board, repos, worktrees, vault, python, backlog, comms, review column
    def answers(self, vault=""):
        return ["Alex", "", "ACME, Blue / Green", "", "", "", vault, "", "", "", ""]

    def test_first_install(self):
        _, out = self.run_install("--apply", answers=self.answers())
        self.assertIn("Next steps", out)
        self.assertNotIn("stopped", out)
        cfg = json.loads((self.home / ".agent-board/config.json").read_text(encoding="utf-8"))
        self.assertEqual(cfg["projects"], ["ACME", "Blue / Green"])
        self.assertEqual(cfg["empty_tab_minutes"], 5)
        self.assertEqual(cfg["finished_terminal_minutes"], 1440)
        mod = self.home / ".config/herdr-app/mods/taskboard"
        local = json.loads((mod / "local.json").read_text(encoding="utf-8"))
        self.assertEqual(local["empty_tab_minutes"], 5)
        self.assertEqual(local["finished_terminal_minutes"], 1440)
        self.assertTrue((mod / "sweep.js").is_file())
        board, vault = Path(cfg["board_dir"]), Path(cfg["vault_dir"])
        self.assertTrue((board / "backlog/config.yml").is_file())
        themes = json.loads((board / "themes.json").read_text(encoding="utf-8"))["themes"]
        self.assertEqual([t["key"] for t in themes][:4], ["delivery", "acme", "blue-green", "decisions"])
        self.assertTrue((vault / "Projects/ACME/ACME.md").read_text(encoding="utf-8").startswith("# ACME\n"))
        self.assertTrue((vault / "Projects/Blue Green/Blue Green.md").is_file())
        self.assertIn("{{title}}", (vault / "Templates/Decision.md").read_text(encoding="utf-8"))
        self.assertIn("[[ACME]]", (vault / "Home.md").read_text(encoding="utf-8"))
        mods = self.home / ".config/herdr-app/mods"
        for m in ("board-tabs", "taskboard", "transcript", "agent-usage", "file-editor"):
            self.assertTrue((mods / m / "mod.json").is_file(), m)
        self.assertFalse((mods / "agent-usage/local.json").exists())
        self.assertTrue((mods / "file-editor/LICENSE").is_file())
        keys = json.loads(self.keys.read_text(encoding="utf-8"))
        self.assertEqual(keys["global"]["alt-shift-u"], "mod.open:agent-usage")
        self.assertIn("mod:file-editor", keys)
        if shutil.which("node"):
            self.assertIn("claude-statusline.mjs", json.loads(self.settings.read_text(encoding="utf-8"))["statusLine"]["command"])

        (vault / "Home.md").write_text("mine", encoding="utf-8")
        _, out = self.run_install("--apply")
        self.assertIn("Done: 0 change(s) made.", out)
        self.assertNotIn("Next steps", out)
        self.assertEqual((vault / "Home.md").read_text(encoding="utf-8"), "mine")

        self.run_install("--uninstall", "--apply")
        self.assertEqual(json.loads(self.keys.read_text(encoding="utf-8")), USER_KEYS)
        self.assertFalse(self.settings.exists())
        self.assertFalse((mods / "agent-usage").exists())
        self.assertTrue((board / "themes.json").is_file() and (vault / "Home.md").is_file())

    def test_own_status_line_and_vault_stay(self):
        self.settings.parent.mkdir(parents=True)
        self.settings.write_text(json.dumps({"statusLine": {"type": "command", "command": "mine"}}), encoding="utf-8")
        vault = self.home / "notes"
        vault.mkdir()
        for n in ("a", "b"):
            (vault / f"{n}.md").write_text(n, encoding="utf-8")
        self.run_install("--apply", answers=self.answers(vault=str(vault)))
        self.assertEqual(json.loads(self.settings.read_text(encoding="utf-8"))["statusLine"]["command"], "mine")
        self.assertEqual(sorted(p.name for p in vault.iterdir()), ["a.md", "b.md"])
        self.run_install("--uninstall", "--apply")
        self.assertEqual(json.loads(self.settings.read_text(encoding="utf-8"))["statusLine"]["command"], "mine")

    def test_dry_run_offers_to_install(self):
        _, out = self.run_install(answers=self.answers() + ["n"])
        self.assertIn("Dry run: nothing written", out)
        self.assertFalse((self.home / ".agent-board").exists())
        _, out = self.run_install(answers=self.answers() + ["y"])
        self.assertIn("Next steps", out)
        self.assertTrue((self.home / ".agent-board/installed.json").is_file())

    def test_no_vault(self):
        self.run_install("--apply", answers=self.answers(vault="none"))
        self.assertIsNone(json.loads((self.home / ".agent-board/config.json").read_text(encoding="utf-8"))["vault_dir"])
        self.assertFalse((self.home / "vault").exists())


class WriteManifestOnInterrupt(unittest.TestCase):
    """TASK-165: the install record is written even when --apply is interrupted (Ctrl+C, a kill) partway through
    the steps, not only after a handled error, so a re-run doesn't leave the kit's own files unrecorded."""

    def test_keyboard_interrupt_mid_apply_still_writes_the_record(self):
        home = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, home, ignore_errors=True)
        written = home / "written.txt"
        state = home / ".agent-board"
        paths = install.Paths(home=home, herdr=home / ".config/herdr-app", claude=home / ".claude",
                              state=state, config=state / "config.json", manifest=state / "installed.json")
        plan = install.Plan(cfg={}, paths=paths, apply=True, test_home=True, manifest={})
        plan.considered.add(install.posix(written))
        plan.new_files[install.posix(written)] = install.sha(b"x")

        def write_then_raise():
            written.write_bytes(b"x")
            raise KeyboardInterrupt

        plan.steps.append(write_then_raise)
        out = io.StringIO()
        with mock.patch.object(install, "build_plan", return_value=plan), redirect_stdout(out), redirect_stderr(out):
            with self.assertRaises(KeyboardInterrupt):
                install.main(["--home", str(home), "--no-check", "--apply"])
        self.assertTrue(paths.manifest.is_file(), "installed.json must be written although the step raised")
        record = json.loads(paths.manifest.read_text(encoding="utf-8"))
        self.assertEqual(record["files"].get(install.posix(written)), install.sha(b"x"))

    def test_interrupted_update_keeps_pending_old_entry_and_rerun_updates_it(self):
        for error in (KeyboardInterrupt, OSError):
            with self.subTest(error=error.__name__), tempfile.TemporaryDirectory() as folder:
                home = Path(folder)
                state = home / ".agent-board"
                paths = install.Paths(home=home, herdr=home / ".config/herdr-app", claude=home / ".claude",
                                      state=state, config=state / "config.json", manifest=state / "installed.json")
                targets = [home / "first.txt", home / "pending.txt"]
                old_files = {}
                for target in targets:
                    target.write_bytes(b"old")
                    old_files[install.posix(target)] = install.sha(b"old")
                state.mkdir()
                paths.manifest.write_bytes(install.dumps({"files": old_files}))

                def build_plan(_args, _paths):
                    record = install.load_json(paths.manifest, "installed.json")
                    plan = install.Plan(cfg={}, paths=paths, apply=True, test_home=True, manifest=record)
                    for target in targets:
                        install.plan_file(plan, target, b"new")
                    return plan

                interrupted = build_plan(None, paths)

                def stop():
                    raise error()

                interrupted.steps.insert(1, stop)
                args = ["--home", str(home), "--no-check", "--apply"]
                with mock.patch.object(install, "prerequisites", return_value=([], [])), \
                        redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                    with mock.patch.object(install, "build_plan", return_value=interrupted):
                        if error is KeyboardInterrupt:
                            with self.assertRaises(KeyboardInterrupt):
                                install.main(args)
                        else:
                            self.assertEqual(install.main(args), 1)
                    record = install.load_json(paths.manifest, "installed.json")
                    self.assertEqual(record["files"], {install.posix(targets[0]): install.sha(b"new"),
                                                       install.posix(targets[1]): install.sha(b"old")})
                    self.assertEqual(targets[1].read_bytes(), b"old")
                    with mock.patch.object(install, "build_plan", side_effect=build_plan):
                        self.assertEqual(install.main(args), 0)
                record = install.load_json(paths.manifest, "installed.json")
                for target in targets:
                    self.assertEqual(target.read_bytes(), b"new")
                    self.assertEqual(record["files"][install.posix(target)], install.sha(b"new"))


class GetBacklog(unittest.TestCase):
    def test_wrong_checksum_writes_nothing(self):
        target = Path(tempfile.mkdtemp()) / "backlog" / "backlog.exe"
        with mock.patch.object(install, "backlog_default", lambda: target), \
                mock.patch.object(install.urllib.request, "urlopen", lambda *_a, **_k: io.BytesIO(b"not it")), \
                redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(install.get_backlog(), 1)
        self.assertFalse(target.exists())


if __name__ == "__main__":
    unittest.main()
