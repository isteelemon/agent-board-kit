"""Python twin of the theme rule (vault_sync.py, claim.py) against the shared case list tests/theme-cases.json
(the JavaScript rule, herdr/mods/taskboard/themes.js, passes the same file in tests/themes.test.mjs).

    python -I tests/test_themes.py            (or: python -m unittest discover -s tests)

Stdlib only, Python 3.12. The tools read ~/.agent-board/config.json at import, so a throwaway config is used.
"""
import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

KIT = Path(__file__).resolve().parent.parent
CASES = json.loads((KIT / "tests" / "theme-cases.json").read_text(encoding="utf-8"))


def load(name: str, board: Path):
    cfg = board / "config.json"
    cfg.write_text(json.dumps({"board_dir": str(board), "owner_name": "Alex"}), encoding="utf-8")
    os.environ["AGENT_BOARD_CONFIG"] = str(cfg)
    spec = importlib.util.spec_from_file_location(f"{name}_under_test", KIT / "board" / "tools" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class ThemeTwin(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.board = Path(cls.tmp.name)
        (cls.board / "themes.json").write_text(json.dumps({"themes": CASES["themes"]}), encoding="utf-8")
        cls.vs, cls.claim = load("vault_sync", cls.board), load("claim", cls.board)
        cls.cards = {t["id"]: t for t in CASES["tasks"]}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_vault_sync_cases_and_order(self):
        vs, themes = self.vs, self.vs.load_themes(self.board)
        self.assertEqual([t["key"] for t in themes], [t["key"] for t in CASES["themes"]])
        groups = vs.story_groups(self.cards)
        for tid, t in self.cards.items():
            self.assertEqual(vs.theme_of(t, themes, groups), CASES["expect"][tid]["theme"], f"{tid} theme")
            self.assertEqual(vs.no_jira(t, themes, groups), CASES["expect"][tid]["noJira"], f"{tid} noJira")
        order = sorted(self.cards, key=lambda i: (vs.theme_rank(vs.theme_of(self.cards[i], themes, groups), themes),
                                                  vs.id_sort_key(i)))
        self.assertEqual(order, CASES["order"])

    def test_claim_cases_and_order(self):
        c, themes = self.claim, self.claim.load_themes(self.board)
        groups = c.story_groups(self.cards)
        for tid, t in self.cards.items():
            self.assertEqual(c.theme_of(t, themes, groups), CASES["expect"][tid]["theme"], f"{tid} theme")
        order = sorted(self.cards, key=lambda i: (c.theme_rank(c.theme_of(self.cards[i], themes, groups), themes),
                                                  c.task_number(self.cards[i])))
        self.assertEqual(order, CASES["order"])

    def test_claim_and_vault_sync_group_alike(self):
        self.assertEqual(self.claim.story_groups(self.cards), set(self.vs.story_groups(self.cards)))

    def test_no_themes_file_means_no_themes(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(self.vs.load_themes(Path(d)), [])
            (Path(d) / "themes.json").write_text("{nope", encoding="utf-8")
            self.assertEqual(self.vs.load_themes(Path(d)), [])
        no_stories = [dict(t, stories=False) for t in self.vs.load_themes(self.board)]
        self.assertIsNone(self.vs.theme_of(self.cards["TASK-1"], no_stories, {}))

    def test_parse_like_js(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "themes.json").write_text(
                json.dumps({"themes": [{"key": "A", "title": "x"}, {"key": "a"}, {}]}), encoding="utf-8")
            self.assertEqual([t["key"] for t in self.vs.load_themes(Path(d))], ["a"])
            self.assertEqual([t["key"] for t in self.claim.load_themes(Path(d))], ["a"])


if __name__ == "__main__":
    unittest.main()
