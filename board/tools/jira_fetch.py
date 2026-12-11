"""Fetch the owner's open Jira stories and import them as story cards, with one command and no schedule.

    python -I <board_dir>/tools/jira_fetch.py            dry run: fetch, write the CSV, list the cards to create
    python -I <board_dir>/tools/jira_fetch.py --apply    fetch and create the cards
    python -I <board_dir>/tools/jira_fetch.py --fetch-only   only write the CSV, no import

The API token stays inside this script: it is read from the OS credential store through `git credential fill`
(a subprocess, host `jira_credential_host`) and goes only into the Authorization header of the HTTPS request. It is
never printed, logged, put into an environment variable or a command line, and error messages never echo
request headers. Only the fields summary and issuetype are requested, so no descriptions or comments reach the disk.
The CSV (columns Issue key, Summary, Issue Type) is written to `jira_csv_path`; import_jira_csv.py then reads it
(same folder, same python, same config), so its skip rules apply and a second --apply creates nothing.

Config (~/.agent-board/config.json, $AGENT_BOARD_CONFIG overrides):
  jira_base_url         site root, e.g. "https://example.atlassian.net" (required)
  jira_project          project key; used for the default JQL
  jira_jql              JQL; default: project = <jira_project> AND issuetype = Story AND statusCategory != Done
                        AND assignee = currentUser()   (currentUser() is the token owner)
  jira_credential_host  host under which the token is stored in the credential store, default "jira-board.local"
  jira_csv_path         where the CSV goes, default <board_dir>/jira_stories.csv
Store the token once (Git Credential Manager) with: protocol=https, host=<jira_credential_host>, username=<Atlassian
account email>, password=<token>, fed to `git credential approve` on stdin (not as an argument).
A scoped token needs the gateway URL, not the site URL; the cloud id comes from <jira_base_url>/_edge/tenant_info.
Exit codes: 0 ok, 1 error, 2 not configured. Stdlib only, Python 3.12.
"""
import argparse
import base64
import csv
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_HOST = "jira-board.local"
PAGE_SIZE = 100
FIELDS = "summary,issuetype"  # nothing else is ever requested


def load_config() -> dict:
    path = Path(os.environ.get("AGENT_BOARD_CONFIG") or Path.home() / ".agent-board" / "config.json")
    if not path.is_file():
        print(f"agent-board: not configured ({path.as_posix()} missing), run install.py", file=sys.stderr)
        sys.exit(2)
    cfg = json.loads(path.read_text(encoding="utf-8"))
    if not cfg.get("jira_base_url"):
        print(f"jira_fetch: jira_base_url is not set in {path.as_posix()}", file=sys.stderr)
        sys.exit(2)
    if not cfg.get("jira_jql") and not cfg.get("jira_project"):
        print(f"jira_fetch: set jira_project or jira_jql in {path.as_posix()}", file=sys.stderr)
        sys.exit(2)
    if not cfg.get("board_dir"):
        print(f"agent-board: board_dir is not set in {path.as_posix()}, run install.py", file=sys.stderr)
        sys.exit(2)
    return cfg


def default_jql(project: str) -> str:
    return (f"project = {project} AND issuetype = Story AND statusCategory != Done "
            "AND assignee = currentUser() ORDER BY key")


def read_credential(host: str) -> tuple[str, str]:
    """(username, token) from the credential store. Never prints; the token is returned only to the caller."""
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never")
    try:
        r = subprocess.run(["git", "credential", "fill"], input=f"protocol=https\nhost={host}\n\n",
                           capture_output=True, text=True, env=env, timeout=30)
    except (OSError, subprocess.TimeoutExpired) as e:
        sys.exit(f"jira_fetch: git credential fill failed ({type(e).__name__})")
    fields = dict(line.split("=", 1) for line in r.stdout.splitlines() if "=" in line)
    if r.returncode != 0 or not fields.get("password"):
        sys.exit(f"jira_fetch: no token stored for host {host} (see the docstring for how to store it)")
    return fields.get("username", ""), fields["password"]


def http_json(url: str, auth: str | None = None, body: dict | None = None) -> dict:
    headers = {"Accept": "application/json"}
    if auth:
        headers["Authorization"] = auth
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:  # status only: the response and the request headers stay out of the message
        hint = " (token expired or revoked? renew it in the credential store)" if e.code in (401, 403) else ""
        sys.exit(f"jira_fetch: Jira answered HTTP {e.code} for {url.split('?')[0]}{hint}")
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        sys.exit(f"jira_fetch: request to {url.split('?')[0]} failed ({type(e).__name__})")


def fetch_issues(base_url: str, jql: str, user: str, token: str) -> list[dict]:
    base = base_url.rstrip("/")
    cloud_id = http_json(f"{base}/_edge/tenant_info").get("cloudId")
    if not cloud_id:
        sys.exit(f"jira_fetch: no cloudId in {base}/_edge/tenant_info")
    auth = "Basic " + base64.b64encode(f"{user}:{token}".encode()).decode()
    url = f"https://api.atlassian.com/ex/jira/{cloud_id}/rest/api/3/search/jql"
    issues, page_token = [], None
    while True:
        body = {"jql": jql, "fields": FIELDS.split(","), "maxResults": PAGE_SIZE}
        if page_token:
            body["nextPageToken"] = page_token
        page = http_json(url, auth, body)
        issues += page.get("issues", [])
        page_token = page.get("nextPageToken")
        if page.get("isLast", True) or not page_token:
            return issues


def write_csv(issues: list[dict], path: Path) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["Issue key", "Summary", "Issue Type"])
        for i in issues:
            fields = i.get("fields") or {}
            w.writerow([i.get("key", ""), " ".join(str(fields.get("summary") or "").split()),
                        (fields.get("issuetype") or {}).get("name", "")])
    return len(issues)


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description="Fetch open Jira stories and import them as cards (dry run by default).")
    ap.add_argument("--apply", action="store_true", help="create the cards (default: dry run)")
    ap.add_argument("--fetch-only", action="store_true", help="write the CSV and stop, no import")
    a = ap.parse_args()

    cfg = load_config()
    jql = cfg.get("jira_jql") or default_jql(cfg["jira_project"])
    out = Path(cfg.get("jira_csv_path") or Path(cfg["board_dir"]) / "jira_stories.csv")
    user, token = read_credential(cfg.get("jira_credential_host") or DEFAULT_HOST)
    issues = fetch_issues(cfg["jira_base_url"], jql, user, token)
    del token
    n = write_csv(issues, out)
    print(f"jira_fetch: {n} issue(s) written to {out.as_posix()}")
    if a.fetch_only:
        return 0
    cmd = [sys.executable, "-I", str(Path(__file__).resolve().with_name("import_jira_csv.py")), str(out)]
    if a.apply:
        cmd.append("--apply")
    return subprocess.run(cmd).returncode


if __name__ == "__main__":
    sys.exit(main())
