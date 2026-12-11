"""jira_fetch.py: CSV shape (readable by import_jira_csv.py), JQL default, paging, token never in output.

    python -I tests/test_jira_fetch.py
"""
import contextlib
import csv
import importlib.util
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

TOOLS = Path(__file__).resolve().parent.parent / "board" / "tools"
TOKEN = "SECRET-TOKEN-123"


def load():
    spec = importlib.util.spec_from_file_location("jira_fetch", TOOLS / "jira_fetch.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class JiraFetch(unittest.TestCase):
    def setUp(self):
        self.m = load()

    def test_default_jql(self):
        j = self.m.default_jql("ABC")
        self.assertIn("project = ABC", j)
        self.assertIn("assignee = currentUser()", j)

    def test_csv_matches_importer_columns(self):
        issues = [{"key": "ABC-1", "fields": {"summary": "Two  words\nhere", "issuetype": {"name": "Story"}}},
                  {"key": "ABC-2", "fields": {"summary": None, "issuetype": None}}]
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "sub" / "s.csv"
            self.assertEqual(self.m.write_csv(issues, p), 2)
            rows = list(csv.reader(p.open(encoding="utf-8-sig", newline="")))
        self.assertEqual(rows[0], ["Issue key", "Summary", "Issue Type"])
        self.assertEqual(rows[1], ["ABC-1", "Two words here", "Story"])
        self.assertEqual(rows[2], ["ABC-2", "", ""])
        imp = (TOOLS / "import_jira_csv.py").read_text(encoding="utf-8")
        for h in ("issue key", "summary", "issue type"):
            self.assertIn(f'"{h}"', imp)

    def test_paging_and_requested_fields(self):
        calls = []

        def fake(url, auth=None, body=None):
            calls.append((url, body))
            if "tenant_info" in url:
                return {"cloudId": "cid"}
            if not body.get("nextPageToken"):
                return {"issues": [{"key": "A-1"}], "nextPageToken": "t2", "isLast": False}
            return {"issues": [{"key": "A-2"}], "isLast": True}

        with mock.patch.object(self.m, "http_json", fake):
            got = self.m.fetch_issues("https://x.example", "jql", "u", TOKEN)
        self.assertEqual([i["key"] for i in got], ["A-1", "A-2"])
        self.assertIn("/ex/jira/cid/rest/api/3/search/jql", calls[1][0])
        self.assertEqual(calls[1][1]["fields"], ["summary", "issuetype"])

    def test_token_not_printed(self):
        buf = io.StringIO()
        cfg_dir = tempfile.mkdtemp()
        cfg = Path(cfg_dir) / "c.json"
        cfg.write_text(json.dumps({"board_dir": cfg_dir, "jira_base_url": "https://x.example",
                                   "jira_project": "A", "jira_csv_path": str(Path(cfg_dir) / "o.csv")}))
        with mock.patch.dict(os.environ, {"AGENT_BOARD_CONFIG": str(cfg)}), \
                mock.patch.object(self.m, "read_credential", lambda h: ("u", TOKEN)), \
                mock.patch.object(self.m, "fetch_issues", lambda *a: [{"key": "A-1", "fields": {"summary": "s"}}]), \
                mock.patch("sys.argv", ["jira_fetch.py", "--fetch-only"]), \
                contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
            self.assertEqual(self.m.main(), 0)
        self.assertNotIn(TOKEN, buf.getvalue())
        self.assertNotIn(TOKEN, (Path(cfg_dir) / "o.csv").read_text(encoding="utf-8-sig"))


if __name__ == "__main__":
    unittest.main()
