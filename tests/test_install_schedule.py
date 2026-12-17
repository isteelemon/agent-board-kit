"""plan_schedule() and the scheduled mirror task's battery settings (TASK-47, from the TASK-27 review):
install.py sets allow-on-battery only when it creates the task; an existing task was reported 'same' without
checking, so a failed powershell step (or any other way the settings ended up wrong) left a task a re-run
never fixed.

    python -I tests/test_install_schedule.py            (or: python -m unittest discover -s tests)

Fakes schtasks/powershell through subprocess.run so it runs on any OS and touches no real scheduled task.
Stdlib only, Python 3.12.
"""
import importlib.util
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

KIT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("kit_install_schedule", KIT / "install.py")
install = importlib.util.module_from_spec(spec)
sys.modules["kit_install_schedule"] = install
spec.loader.exec_module(install)

TASK = install.SCHEDULED_TASK


def settings_json(disallow: bool, stop: bool) -> bytes:
    return json.dumps({"DisallowStartIfOnBatteries": disallow, "StopIfGoingOnBatteries": stop}).encode("utf-8")


def fake_run(exists: bool, settings: bytes | None):
    """A stand-in for subprocess.run covering the schtasks/powershell calls plan_schedule makes."""
    def run(cmd, **kwargs):
        if cmd[:3] == ["schtasks", "/Query", "/TN"]:
            return mock.Mock(returncode=0 if exists else 1, stdout=b"")
        if cmd[:1] == ["powershell.exe"] and "Get-ScheduledTask" in cmd[-1]:
            return mock.Mock(returncode=0, stdout=settings if settings is not None else b"")
        return mock.Mock(returncode=0, stdout=b"")
    return run


def make_plan(manifest=None):
    cfg = {"vault_dir": "/vault", "board_dir": "/board", "python": "python"}
    return install.Plan(cfg=cfg, paths=None, apply=False, test_home=False, manifest=manifest or {})


class TaskAllowsBattery(unittest.TestCase):
    def test_true_when_both_false(self):
        with mock.patch.object(install.subprocess, "run", fake_run(True, settings_json(False, False))):
            self.assertIs(install.task_allows_battery(TASK), True)

    def test_false_when_either_true(self):
        with mock.patch.object(install.subprocess, "run", fake_run(True, settings_json(True, False))):
            self.assertIs(install.task_allows_battery(TASK), False)
        with mock.patch.object(install.subprocess, "run", fake_run(True, settings_json(False, True))):
            self.assertIs(install.task_allows_battery(TASK), False)

    def test_none_when_powershell_prints_nothing(self):
        # e.g. the task vanished between task_exists() and the query, or Get-ScheduledTask errored to stderr
        with mock.patch.object(install.subprocess, "run", fake_run(True, b"")):
            self.assertIsNone(install.task_allows_battery(TASK))

    def test_none_when_output_is_not_json(self):
        with mock.patch.object(install.subprocess, "run", fake_run(True, b"not json")):
            self.assertIsNone(install.task_allows_battery(TASK))


class PlanScheduleExistingTask(unittest.TestCase):
    """The bug: an existing task was reported 'same' without checking, so a failed powershell step on an
    earlier run left a task that never got fixed."""

    def test_existing_task_already_on_battery_is_left_alone(self):
        plan = make_plan()
        with mock.patch.object(install.subprocess, "run", fake_run(True, settings_json(False, False))):
            install.plan_schedule(plan)
        self.assertEqual(plan.steps, [])
        self.assertIn("same", plan.lines[-1])
        self.assertEqual(plan.manifest["scheduled_task"], TASK)

    def test_existing_task_missing_battery_settings_is_fixed(self):
        plan = make_plan()
        calls = []
        real = fake_run(True, settings_json(True, True))

        def run(cmd, **kwargs):
            calls.append(cmd)
            return real(cmd, **kwargs)

        with mock.patch.object(install.subprocess, "run", run):
            install.plan_schedule(plan)
        self.assertEqual(len(plan.steps), 1, "a fix step must be planned, not skipped as 'same'")
        self.assertIn("fix", plan.lines[-1])
        with mock.patch.object(install.subprocess, "run", run):
            for step in plan.steps:
                step()
        self.assertTrue(any(c[:1] == ["powershell.exe"] and "Set-ScheduledTask" in c[-1] for c in calls),
                         "must re-apply the battery settings")
        # no second schtasks /Create: an existing task is fixed in place, not recreated
        self.assertFalse(any(c[:3] == ["schtasks", "/Create", "/TN"] for c in calls))

    def test_existing_task_unreadable_settings_is_fixed_not_assumed_same(self):
        plan = make_plan()
        with mock.patch.object(install.subprocess, "run", fake_run(True, b"")):
            install.plan_schedule(plan)
        self.assertEqual(len(plan.steps), 1)
        self.assertIn("fix", plan.lines[-1])

    def test_missing_task_is_still_created_with_battery_settings(self):
        plan = make_plan()
        with mock.patch.object(install.subprocess, "run", fake_run(False, None)):
            install.plan_schedule(plan)
        self.assertEqual(len(plan.steps), 2)
        self.assertIn("create", plan.lines[-1])


if __name__ == "__main__":
    unittest.main()
