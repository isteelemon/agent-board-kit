"""The provider warning must reach people running installer checks, not just docs readers."""
import contextlib
import importlib.util
import io
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("kit_install", Path(__file__).resolve().parents[1] / "install.py")
install = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = install
spec.loader.exec_module(install)


class OpenCodeNoticeTest(unittest.TestCase):
    def test_check_prints_safety_and_model_notice(self):
        out = io.StringIO()
        with patch.object(install, "prerequisites", return_value=([], [])), contextlib.redirect_stdout(out):
            self.assertEqual(install.main(["--check"]), 0)
        text = out.getvalue()
        for required in ("bchat/gpt-6.1-sol", "Do NOT enable", "system instructions disappeared",
                         "BOTH cache reads and intact instructions", "Existing sessions are not switched",
                         "reset are unknown"):
            self.assertIn(required, text)


if __name__ == "__main__":
    unittest.main()
