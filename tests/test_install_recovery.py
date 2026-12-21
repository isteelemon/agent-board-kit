"""Interrupted installs use synthetic files in throwaway profiles only."""
import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
from unittest import mock

spec = importlib.util.spec_from_file_location("recovery_install", Path(__file__).resolve().parents[1] / "install.py")
install = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = install
spec.loader.exec_module(install)


class Recovery(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        home = Path(folder.name)
        self.paths = install.Paths(home, home / "herdr", home / "claude", home / "state",
                                   home / "state/config.json", home / "state/installed.json")

    def plan(self, old=None):
        old = old or {}
        install.atomic_write(self.paths.manifest, install.dumps(old))
        return install.Plan({}, self.paths, True, True, json.loads(json.dumps(old)))

    def test_hard_exit_recovers_fresh_and_updated_files_and_rerun(self):
        for update in (False, True):
            with self.subTest(update=update):
                target = self.paths.home / "owned.txt"
                old = {}
                if update:
                    target.write_bytes(b"old")
                    old = {"files": {install.posix(target): install.sha(b"old")}}
                plan = self.plan(old)
                install.plan_file(plan, target, b"new")
                # A separate process exits inside main's apply loop, bypassing finally entirely.
                script = '''
import importlib.util, sys, os
from pathlib import Path
from unittest import mock
spec = importlib.util.spec_from_file_location("child_install", sys.argv[1])
m = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = m
spec.loader.exec_module(m)
h = Path(sys.argv[2])
p = m.Paths(h, h / "herdr", h / "claude", h / "state", h / "state/config.json", h / "state/installed.json")
plan = m.Plan({}, p, True, True, m.load_record(p))
m.plan_file(plan, h / "owned.txt", b"new")
plan.steps.append(lambda: os._exit(17))
with mock.patch.object(m, "build_plan", return_value=plan), mock.patch.object(m, "prerequisites", return_value=([], [])):
    m.main(["--home", str(h), "--apply", "--no-check"])
'''
                result = subprocess.run([sys.executable, "-I", "-c", script, str(install.KIT / "install.py"),
                                         str(self.paths.home)], capture_output=True, text=True)
                self.assertEqual(result.returncode, 17, result.stderr)
                self.assertTrue(install.journal_path(self.paths).is_file())
                recovered = install.load_record(self.paths)
                self.assertEqual(recovered["files"][install.posix(target)], install.sha(b"new"))
                rerun = install.Plan({}, self.paths, True, True, recovered)
                install.plan_file(rerun, target, b"newer")
                self.assertFalse(rerun.attention)
                install.begin_apply(rerun)
                for step in rerun.steps:
                    step()
                install.write_manifest(rerun)
                self.assertEqual(target.read_bytes(), b"newer")
                self.assertFalse(install.journal_path(self.paths).exists())
                # The next loop's first install must really be fresh.
                target.unlink()

    def test_pending_metadata_and_stale_removals_stay_owned_until_done(self):
        stale = self.paths.home / "stale.txt"
        stale.write_bytes(b"old")
        old = {"files": {install.posix(stale): install.sha(b"old")},
               "keys_added": {"global/ctrl-1": "old-action", "global/ctrl-2": "obsolete"},
               "keys_replaced": {"global/ctrl-1": "owner-action"},
               "hook_commands": {"SessionStart": ["old.sh", "obsolete.sh"]}, "status_line": "old-status"}
        keys = self.paths.herdr / "keys.json"
        settings = self.paths.claude / "settings.json"
        install.atomic_write(keys, install.dumps({"global": {"ctrl-1": "old-action", "ctrl-2": "obsolete"}}))
        install.atomic_write(settings, install.dumps({"hooks": {"SessionStart": [
            {"hooks": [{"command": "old.sh"}, {"command": "obsolete.sh"}]}]},
            "statusLine": {"command": "old-status"}}))
        plan = self.plan(old)
        plan.manifest.update(keys_added={"global/ctrl-1": "new-action"},
                             hook_commands={"SessionStart": ["new.sh"]}, status_line="new-status")
        install.begin_apply(plan)
        install.write_manifest(plan)  # stop before any planned changes
        record = install.load_record(self.paths)
        for field in ("files", "keys_added", "keys_replaced", "hook_commands", "status_line"):
            self.assertEqual(record[field], old[field], field)
        install.begin_apply(plan)
        install.atomic_write(keys, install.dumps({"global": {"ctrl-1": "new-action"}}))
        install.atomic_write(settings, install.dumps({"hooks": {"SessionStart": [
            {"hooks": [{"command": "new.sh"}]}]}, "statusLine": {"command": "new-status"}}))
        stale.unlink()
        install.write_manifest(plan)
        record = install.load_record(self.paths)
        self.assertEqual(record["files"], {})
        for field in ("keys_added", "keys_replaced", "hook_commands", "status_line"):
            self.assertEqual(record[field], plan.manifest[field], field)

    def test_recovery_does_not_claim_preexisting_identical_owner_files(self):
        target = self.paths.home / "owner.txt"
        target.write_bytes(b"same")
        plan = self.plan()
        install.plan_file(plan, target, b"same")
        install.begin_apply(plan)
        self.assertNotIn(install.posix(target), install.load_record(self.paths)["files"])

    def test_real_key_and_hook_plans_checkpoint_before_and_after_steps(self):
        keys = self.paths.herdr / "keys.json"
        settings = self.paths.claude / "settings.json"
        old_command = "bash old-role.sh"
        new_command = "bash new-role.sh"
        old = {"keys_added": {"global/ctrl-1": "old-action", "global/ctrl-2": "obsolete"},
               "keys_replaced": {"global/ctrl-1": "owner-action"},
               "hook_commands": {"SessionStart": [old_command]}, "status_line": None}
        install.atomic_write(keys, install.dumps({"global": {"ctrl-1": "old-action", "ctrl-2": "obsolete",
                                                            "ctrl-3": "identical-owner"}}))
        install.atomic_write(settings, install.dumps({"hooks": {"SessionStart": [{"hooks": [
            {"type": "command", "command": old_command},
            {"type": "command", "command": "bash owner.sh"}]}]}}))
        src_keys, src_hooks = self.paths.home / "keys-source.json", self.paths.home / "hooks-source.json"
        src_keys.write_bytes(install.dumps({"global": {"ctrl-1": "new-action", "ctrl-3": "identical-owner"}}))
        src_hooks.write_bytes(install.dumps({"hooks": {"SessionStart": [{"hooks": [
            {"type": "command", "command": new_command},
            {"type": "command", "command": "bash owner.sh"}]}]}}))

        def build():
            plan = install.Plan({}, self.paths, True, True, install.load_record(self.paths))
            with mock.patch.object(install, "source", side_effect=lambda _p, rel:
                                   src_keys if rel == "herdr/keys.add.json" else src_hooks), \
                    mock.patch.object(install.shutil, "which", return_value=None):
                install.plan_keys(plan, set())
                install.plan_settings(plan, {}, {}, set())
            return plan

        self.plan(old)
        plan = build()
        install.begin_apply(plan)
        install.write_manifest(plan)
        record = install.load_record(self.paths)
        self.assertEqual(record["keys_added"], old["keys_added"])
        self.assertEqual(record["hook_commands"], old["hook_commands"])
        rerun = build()
        install.begin_apply(rerun)
        for step in rerun.steps:
            step()
        install.write_manifest(rerun)
        record = install.load_record(self.paths)
        self.assertEqual(record["keys_added"], {"global/ctrl-1": "new-action"})
        self.assertEqual(record["keys_replaced"], {"global/ctrl-1": "owner-action"})
        self.assertEqual(record["hook_commands"], {"SessionStart": [new_command]})
        self.assertNotIn("ctrl-2", json.loads(keys.read_bytes())["global"])
        self.assertEqual(build().steps, [])

    def test_pending_stale_removal_is_replanned_and_modified_file_is_kept(self):
        stale, modified = self.paths.home / "stale.txt", self.paths.home / "modified.txt"
        stale.write_bytes(b"old")
        modified.write_bytes(b"owner")
        old = {"files": {install.posix(p): install.sha(b"old") for p in (stale, modified)}}
        plan = self.plan(old)
        plan.cfg["board_dir"] = str(self.paths.home / "board")
        install.plan_stale(plan)
        install.begin_apply(plan)
        install.write_manifest(plan)
        self.assertEqual(install.load_record(self.paths)["files"], old["files"])
        rerun = install.Plan(plan.cfg, self.paths, True, True, install.load_record(self.paths))
        install.plan_stale(rerun)
        install.begin_apply(rerun)
        for step in rerun.steps:
            step()
        install.write_manifest(rerun)
        self.assertFalse(stale.exists())
        self.assertEqual(modified.read_bytes(), b"owner")
        self.assertEqual(install.load_record(self.paths)["files"],
                         {install.posix(modified): install.sha(b"old")})

    def test_uninstall_can_recover_first_install_without_manifest(self):
        target = self.paths.home / "owned.txt"
        plan = self.plan()
        install.plan_file(plan, target, b"new")
        install.begin_apply(plan)
        plan.steps[0]()
        self.paths.manifest.unlink()
        args = type("Args", (), {"apply": True, "home": str(self.paths.home)})()
        uninstall = install.build_uninstall(args, self.paths)
        for step in uninstall.steps:
            step()
        self.assertFalse(target.exists())
        self.assertFalse(install.journal_path(self.paths).exists())

    def test_failed_atomic_publish_leaves_previous_record_valid(self):
        plan = self.plan({"files": {}})
        before = self.paths.manifest.read_bytes()
        with mock.patch.object(install.os, "replace", side_effect=OSError("publish failed")):
            with self.assertRaises(OSError):
                install.atomic_write(self.paths.manifest, b"partial")
        self.assertEqual(self.paths.manifest.read_bytes(), before)
        self.assertEqual(list(self.paths.manifest.parent.iterdir()), [self.paths.manifest])

    def test_dry_run_reads_pending_recovery_without_writes(self):
        target = self.paths.home / "owned.txt"
        plan = self.plan()
        install.plan_file(plan, target, b"new")
        install.begin_apply(plan)
        plan.steps[0]()
        before = {p: p.read_bytes() for p in self.paths.home.rglob("*") if p.is_file()}
        with mock.patch.object(install, "build_plan", return_value=plan), \
                mock.patch.object(install, "prerequisites", return_value=([], [])), \
                redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(install.main(["--home", str(self.paths.home), "--no-check"]), 0)
        self.assertEqual({p: p.read_bytes() for p in self.paths.home.rglob("*") if p.is_file()}, before)


if __name__ == "__main__":
    unittest.main()
