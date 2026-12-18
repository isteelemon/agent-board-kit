"""Dry-run hints retain a first-install config file without writing to the profile.

    python -I tests/test_install_config_hint.py
"""
import importlib.util
import io
import json
import shlex
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

spec = importlib.util.spec_from_file_location("kit_install", Path(__file__).resolve().parents[1] / "install.py")
install = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = install
spec.loader.exec_module(install)


class ConfigHint(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)

    def hint(self, *args):
        out = io.StringIO()
        plan = mock.Mock(asked=False, attention=[], lines=[], steps=[])
        with mock.patch.object(install, "prerequisites", return_value=([], [])), \
                mock.patch.object(install, "build_plan", return_value=plan), \
                mock.patch.object(install, "build_uninstall", return_value=plan), \
                mock.patch.object(sys.stdin, "isatty", return_value=False), redirect_stdout(out):
            self.assertEqual(install.main(["--home", str(self.home), *args]), 0)
        return out.getvalue().strip().splitlines()[-1]

    def test_first_install_keeps_config(self):
        self.assertTrue(self.hint("--config", "my.json").endswith("run again with --apply --config my.json."))
        self.assertFalse((self.home / ".agent-board").exists())

    def test_config_path_with_spaces_is_quoted(self):
        hint = self.hint("--config", "config files/my config.json")
        flags = hint.split("run again with ", 1)[1][:-1]
        self.assertEqual(shlex.split(flags), ["--apply", "--config", "config files/my config.json"])

    def test_real_noninteractive_dry_run(self):
        keys = self.home / ".config/herdr-app/keys.json"
        keys.parent.mkdir(parents=True)
        keys.write_text("{}", encoding="utf-8")
        cfg = json.loads((install.KIT / "config.example.json").read_text(encoding="utf-8"))
        cfg.update(board_dir=str(self.home / "my-board"), worktree_root=str(self.home / "wt"),
                   backlog_exe="backlog")
        supplied = self.home / "my config.json"
        supplied.write_text(json.dumps(cfg), encoding="utf-8")
        out = io.StringIO()
        with mock.patch.object(install, "prerequisites", return_value=([], [])), \
                mock.patch.object(sys.stdin, "isatty", return_value=False), \
                redirect_stdout(out), redirect_stderr(out):
            self.assertEqual(install.main(["--home", str(self.home), "--config", str(supplied)]), 0)
            hint = out.getvalue().strip().splitlines()[-1]
            flags = shlex.split(hint.split("run again with ", 1)[1][:-1])
            self.assertEqual(flags, ["--apply", "--config", install.posix(supplied)])
            self.assertFalse((self.home / ".agent-board").exists())
            self.assertFalse((self.home / "my-board").exists())
            # The old hint loses the config and cannot ask questions without a tty.
            self.assertEqual(install.main(["--home", str(self.home), "--apply"]), 2)
            self.assertEqual(install.main(["--home", str(self.home), "--no-check", *flags]), 0)
        self.assertTrue((self.home / ".agent-board/config.json").is_file())

    def test_saved_config_does_not_need_supplied_file(self):
        config = self.home / ".agent-board/config.json"
        config.parent.mkdir()
        config.write_text("{}", encoding="utf-8")
        self.assertTrue(self.hint("--config", "my.json").endswith("run again with --apply."))

    def test_no_supplied_config_keeps_original_hint(self):
        self.assertTrue(self.hint().endswith("run again with --apply."))

    def test_uninstall_does_not_need_config(self):
        self.assertTrue(self.hint("--uninstall", "--config", "my.json").endswith("run again with --apply."))


if __name__ == "__main__":
    unittest.main()
