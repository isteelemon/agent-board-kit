"""The shared theme and story rule, board/tools/theme_rule.py (TASK-89), against the shared case list
tests/theme-cases.json (the JavaScript rule, herdr/mods/taskboard/themes.js, passes the same file in
tests/themes.test.mjs). Also checks that vault_sync.py and claim.py both use theme_rule.py (no copy drifts back
in) and pass the same cases through their own call sites.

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
TOOLS = KIT / "board" / "tools"
CASES = json.loads((KIT / "tests" / "theme-cases.json").read_text(encoding="utf-8"))

sys.path.insert(0, str(TOOLS))
import theme_rule  # noqa: E402 - needs sys.path set first


def load(name: str, board: Path):
    cfg = board / "config.json"
    cfg.write_text(json.dumps({"board_dir": str(board), "owner_name": "Alex"}), encoding="utf-8")
    os.environ["AGENT_BOARD_CONFIG"] = str(cfg)
    spec = importlib.util.spec_from_file_location(f"{name}_under_test", TOOLS / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class ThemeRuleTests(unittest.TestCase):
    """theme_rule.py itself against the shared case list."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.board = Path(cls.tmp.name)
        (cls.board / "themes.json").write_text(json.dumps({"themes": CASES["themes"]}), encoding="utf-8")
        cls.cards = {t["id"]: t for t in CASES["tasks"]}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_cases_and_order(self):
        themes = theme_rule.load_themes(self.board)
        self.assertEqual([t["key"] for t in themes], [t["key"] for t in CASES["themes"]])
        groups = theme_rule.story_groups(self.cards)
        for tid, t in self.cards.items():
            self.assertEqual(theme_rule.theme_of(t, themes, groups), CASES["expect"][tid]["theme"], f"{tid} theme")
            self.assertEqual(theme_rule.no_jira(t, themes, groups), CASES["expect"][tid]["noJira"], f"{tid} noJira")
        order = sorted(self.cards, key=lambda i: (
            theme_rule.theme_rank(theme_rule.theme_of(self.cards[i], themes, groups), themes),
            theme_rule.id_sort_key(i)))
        self.assertEqual(order, CASES["order"])

    def test_no_themes_file_means_no_themes(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(theme_rule.load_themes(Path(d)), [])
            (Path(d) / "themes.json").write_text("{nope", encoding="utf-8")
            self.assertEqual(theme_rule.load_themes(Path(d)), [])
        no_stories = [dict(t, stories=False) for t in theme_rule.load_themes(self.board)]
        self.assertIsNone(theme_rule.theme_of(self.cards["TASK-1"], no_stories, {}))

    def test_parse_like_js(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "themes.json").write_text(
                json.dumps({"themes": [{"key": "A", "title": "x"}, {"key": "a"}, {}]}), encoding="utf-8")
            self.assertEqual([t["key"] for t in theme_rule.load_themes(Path(d))], ["a"])


class ToolsUseTheTwin(unittest.TestCase):
    """vault_sync.py and claim.py call theme_rule.py (not a copy of their own) and agree with it."""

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

    def test_vault_sync_is_theme_rule(self):
        for name in ("load_themes", "theme_of", "no_jira", "theme_rank", "story_groups", "is_story", "story_key",
                     "id_sort_key"):
            self.assertIs(getattr(self.vs, name), getattr(theme_rule, name), name)

    def test_claim_is_theme_rule(self):
        for name in ("load_themes", "theme_of", "theme_rank", "story_groups", "is_story"):
            self.assertIs(getattr(self.claim, name), getattr(theme_rule, name), name)

    def test_vault_sync_cases_and_order(self):
        vs, themes = self.vs, self.vs.load_themes(self.board)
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
        self.assertEqual(self.claim.story_groups(self.cards), self.vs.story_groups(self.cards))


if __name__ == "__main__":
    unittest.main()
