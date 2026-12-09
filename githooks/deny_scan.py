"""deny_scan.py - the deny-word scan behind githooks/pre-push (repo only, not part of the zip).

    git config core.hooksPath githooks      once per clone: git then runs githooks/pre-push on every push
    python -I githooks/deny_scan.py --all   scan the whole local history by hand (all refs)

As a pre-push hook it reads the refs to push from stdin and scans every object the push would send: commits
and tags (author, committer, message), file paths and file contents, in every commit of the pushed history,
not only the last tree. Objects the remote already has (its remote-tracking refs, the remote sha of each
pushed ref) are skipped; a new remote gets the full history scanned. A hit blocks the push (exit 1).

Deny words come from the file in config key `deny_words_file` of ~/.agent-board/config.json
(AGENT_BOARD_CONFIG overrides the path), default ~/.agent-board/deny-words.txt. One word or phrase per line,
case-insensitive, matched anywhere (also inside longer words); blank lines and lines starting with # are
skipped (the same rules as build_zip.py --deny-words). The file stays outside the repo. A missing or empty
file blocks the push too, so a check that cannot run never passes silently. Python 3.12, stdlib only.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

DEFAULT_DENY_FILE = "~/.agent-board/deny-words.txt"
MAX_SHOWN = 40


def git(*args: str, data: bytes | None = None) -> bytes:
    r = subprocess.run(["git", *args], input=data, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args[:2])} failed: {r.stderr.decode(errors='replace').strip()}")
    return r.stdout


def deny_file() -> Path:
    cfg = os.environ.get("AGENT_BOARD_CONFIG") or os.path.join(os.path.expanduser("~"), ".agent-board", "config.json")
    value = None
    try:
        with open(cfg, encoding="utf-8") as f:
            value = json.load(f).get("deny_words_file")
    except FileNotFoundError:
        pass
    except (OSError, ValueError, AttributeError) as e:
        raise RuntimeError(f"cannot read {cfg}: {e}") from None
    return Path(os.path.expanduser(str(value or DEFAULT_DENY_FILE)))


def load_words(p: Path) -> list[str]:
    if not p.is_file():
        raise RuntimeError(f"deny-word file {p.as_posix()} missing (one word per line; path from config key "
                           f"deny_words_file)")
    words = [w.strip() for w in p.read_text(encoding="utf-8").splitlines()
             if w.strip() and not w.strip().startswith("#")]
    if not words:
        raise RuntimeError(f"deny-word file {p.as_posix()} has no words")
    return words


def exists(sha: str) -> bool:
    return subprocess.run(["git", "cat-file", "-e", f"{sha}^{{commit}}"], capture_output=True).returncode == 0


def rev_list_args(remote: str, stdin_text: str) -> list[str] | None:
    """rev-list arguments for the objects the push sends; None if it sends nothing (only deletes)."""
    tips, have = [], []
    for line in stdin_text.splitlines():
        parts = line.split()
        if len(parts) != 4:
            continue
        _local_ref, local_sha, _remote_ref, remote_sha = parts
        if set(local_sha) == {"0"}:
            continue  # deleting a remote ref sends nothing
        tips.append(local_sha)
        if set(remote_sha) != {"0"} and exists(remote_sha):
            have.append(remote_sha)
    if not tips:
        return None
    return ["rev-list", "--objects", *tips, "--not", *have, f"--remotes={remote}"]


def objects(args: list[str]) -> list[tuple[str, str]]:
    out = []
    for line in git(*args).decode("utf-8", errors="replace").splitlines():
        sha, _, path = line.partition(" ")
        if sha:
            out.append((sha, path))
    return out


def scan(objs: list[tuple[str, str]], rx: re.Pattern) -> list[str]:
    hits: list[str] = []
    for _sha, path in objs:
        m = path and rx.search(path)
        if m:
            hits.append(f"path {path}: {m.group(0)!r}")
    if not objs:
        return hits
    raw = git("cat-file", "--batch", data="".join(f"{sha}\n" for sha, _ in objs).encode())
    pos = 0
    for sha, path in objs:
        nl = raw.index(b"\n", pos)
        header = raw[pos:nl].decode().split()
        pos = nl + 1
        if len(header) < 3:  # "<sha> missing"
            continue
        kind, size = header[1], int(header[2])
        body = raw[pos:pos + size]
        pos += size + 1
        if kind == "tree":
            continue  # binary; its entry names are the paths scanned above
        where = f"{kind} {sha[:10]}" if kind in ("commit", "tag") else f"file {path or sha[:10]}"
        for n, text in enumerate(body.decode("utf-8", errors="ignore").splitlines(), 1):
            m = rx.search(text)
            if m:
                hits.append(f"{where}:{n}: {m.group(0)!r}")
    return hits


def main(argv: list[str]) -> int:
    try:
        words = load_words(deny_file())
        rx = re.compile("|".join(re.escape(w) for w in words), re.I)
        if argv[:1] == ["--all"]:
            args = ["rev-list", "--objects", "--all"]
        else:
            remote = argv[0] if argv else "origin"
            args = rev_list_args(remote, sys.stdin.read())
            if args is None:
                return 0
        hits = scan(objects(args), rx)
    except (RuntimeError, OSError) as e:
        print(f"deny-word check: {e}; push blocked", file=sys.stderr)
        return 1
    if not hits:
        print("deny-word check: clean", file=sys.stderr)
        return 0
    print(f"deny-word check: {len(hits)} hit(s) in what would be pushed; push blocked:", file=sys.stderr)
    for h in hits[:MAX_SHOWN]:
        print(f"  {h}", file=sys.stderr)
    if len(hits) > MAX_SHOWN:
        print(f"  ... and {len(hits) - MAX_SHOWN} more", file=sys.stderr)
    print("Remove the words from the files and from history (amend or rebase the commits), then push again.",
          file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
