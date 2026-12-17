"""install.py and owner_kept_files (TASK-43): a kit file the owner keeps is not reported as skipped.

    python -I tests/test_install_owner_kept.py
"""
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

KIT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("kit_install", KIT / "install.py")
install = importlib.util.module_from_spec(spec)
sys.modules["kit_install"] = install
spec.loader.exec_module(install)


class OwnerKept(unittest.TestCase):
    def plan(self, kept):
        return install.Plan(cfg={"owner_kept_files": kept}, paths=None, apply=False, test_home=True, manifest={})

    def target(self, content=b"mine"):
        p = Path(tempfile.mkdtemp()) / "manager" / "MANAGER.md"
        p.parent.mkdir()
        p.write_bytes(content)
        return p

    def test_kept_file_is_not_attention(self):
        plan, t = self.plan(["manager/MANAGER.md"]), self.target()
        install.plan_file(plan, t, b"kit")
        self.assertEqual(plan.attention, [])
        self.assertEqual(plan.steps, [])
        self.assertIn("keep", plan.lines[0])

    def test_unlisted_file_still_skipped(self):
        plan, t = self.plan([]), self.target()
        install.plan_file(plan, t, b"kit")
        self.assertEqual(len(plan.attention), 1)

    def test_missing_kept_file_is_written(self):
        plan, t = self.plan(["manager/MANAGER.md"]), self.target()
        t.unlink()
        install.plan_file(plan, t, b"kit")
        self.assertEqual(len(plan.steps), 1)


if __name__ == "__main__":
    unittest.main()
