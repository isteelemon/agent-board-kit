"""The installer fills the new optional key without overwriting an owner's value."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("kit_install", Path(__file__).resolve().parents[1] / "install.py")
install = importlib.util.module_from_spec(spec)
spec.loader.exec_module(install)


class TodoConfigTests(unittest.TestCase):
    def test_optional_default_and_override(self):
        cfg = {"owner_name": "Alex", "owner_short": "alex", "board_dir": str(Path.cwd()),
               "worktree_root": str(Path.cwd()), "python": "python", "backlog_exe": "backlog"}
        self.assertEqual(install.complete_config(cfg)["todo_shown"], 20)
        self.assertEqual(install.complete_config(cfg)["done_shown"], 12)
        self.assertEqual(install.complete_config({**cfg, "todo_shown": 7})["todo_shown"], 7)
        self.assertNotIn("todo_shown", cfg)


if __name__ == "__main__":
    unittest.main()
