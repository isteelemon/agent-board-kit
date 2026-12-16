"""Build the zip of the agent board kit to send to someone.

    python build_zip.py                         dist/agent-board-kit-<version>.zip
    python build_zip.py --version 1.0           name the version yourself
    python build_zip.py --deny-words words.txt  also fail if a file contains one of these words
                                                (one per line, case-insensitive; keep the list outside the kit)

Only the kit's own parts go in (the folders and files of docs/CONTRACT.md section 1). Left out: git data,
nested worktrees or repos, every mod's local.json, a config.json, caches, backups, editor and OS files and
earlier zips. The default version is <date>-<commit> (plus "-dirty" with uncommitted changes), or the date
without git. Every entry sits under agent-board-kit-<version>/ in the zip. Python 3.12, stdlib only.
"""
from __future__ import annotations

import argparse
import fnmatch
import re
import subprocess
import sys
import zipfile
from datetime import date
from pathlib import Path

KIT = Path(__file__).resolve().parent

# what a kit consists of (CONTRACT.md section 1); anything else at the top level stays out
TOP_FILES = ["README.md", "RECIPE.md", "THIRD_PARTY.md", "install.py", "build_zip.py", "config.example.json", ".gitattributes"]
TOP_DIRS = ["docs", "herdr", "board", "claude"]

# personal or generated files that never ship, wherever they are
EXCLUDE_NAMES = [
    "local.json", "config.json", "installed.json", ".claims.lock", "*.lock",
    "*.bak", "*.bak-*", "*.orig", "*.rej", "*.tmp", "*~", "*.swp",
    "gpui-kit.d.ts", "jsconfig.json", "*.pyc", "*.zip", ".DS_Store", "Thumbs.db", "desktop.ini", ".env", ".env.*",
]
EXCLUDE_DIRS = [".git", "__pycache__", ".vscode", ".idea", ".vs", "node_modules", "dist", ".vault-sync",
                ".herdr-locks", "backup*"]


def git(*args: str) -> str | None:
    try:
        r = subprocess.run(["git", "-C", str(KIT), *args], capture_output=True, text=True)
    except OSError:
        return None
    return r.stdout.strip() if r.returncode == 0 else None


def default_version() -> str:
    today = date.today().isoformat()
    commit = git("rev-parse", "--short", "HEAD")
    if not commit:
        return today
    dirty = "-dirty" if git("status", "--porcelain") else ""
    return f"{today}-{commit}{dirty}"


def excluded(rel: Path) -> str | None:
    for part in rel.parts[:-1]:
        if any(fnmatch.fnmatch(part, p) for p in EXCLUDE_DIRS):
            return f"folder {part}"
    if any(fnmatch.fnmatch(rel.name, p) for p in EXCLUDE_NAMES):
        return "personal or generated file"
    return None


def collect() -> tuple[list[Path], list[str]]:
    files, left_out = [], []
    for name in TOP_FILES:
        if (KIT / name).is_file():
            files.append(Path(name))
    for d in TOP_DIRS:
        root = KIT / d
        if not root.is_dir():
            continue
        nested = {p.parent for p in root.rglob(".git")}  # a worktree (.git file) or repo (.git folder) inside
        for p in sorted(root.rglob("*")):
            if not p.is_file():
                continue
            rel = p.relative_to(KIT)
            if any(n == p.parent or n in p.parents for n in nested):
                left_out.append(f"{rel.as_posix()}  (inside a nested git worktree or repo)")
                continue
            why = excluded(rel)
            if why:
                left_out.append(f"{rel.as_posix()}  ({why})")
                continue
            files.append(rel)
    for p in sorted(KIT.iterdir()):
        if p.name not in TOP_FILES and p.name not in TOP_DIRS and p.name != ".git":
            left_out.append(f"{p.name}{'/' if p.is_dir() else ''}  (not a kit part)")
    return files, left_out


def deny_hits(files: list[Path], words_file: Path) -> list[str]:
    words = [w.strip() for w in words_file.read_text(encoding="utf-8").splitlines() if w.strip()
             and not w.startswith("#")]
    if not words:
        return []
    rx = re.compile("|".join(re.escape(w) for w in words), re.I)
    hits = []
    for rel in files:
        text = (KIT / rel).read_bytes().decode("utf-8", errors="ignore")
        for n, line in enumerate(text.splitlines(), 1):
            m = rx.search(line)
            if m:
                hits.append(f"{rel.as_posix()}:{n}: {m.group(0)!r}")
        m = rx.search(rel.as_posix())
        if m:
            hits.append(f"{rel.as_posix()}: path contains {m.group(0)!r}")
    return hits


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Build agent-board-kit-<version>.zip")
    ap.add_argument("--version", help="version in the file name (default <date>-<commit>)")
    ap.add_argument("--out", default=str(KIT / "dist"), help="output folder (default dist/ in the kit)")
    ap.add_argument("--deny-words", type=Path, help="file with words that must not appear in the zip")
    ap.add_argument("--list", action="store_true", help="also list every file in the zip")
    args = ap.parse_args(argv)

    version = args.version or default_version()
    if not re.fullmatch(r"[A-Za-z0-9._-]+", version):
        print(f"build_zip.py: version {version!r} may hold only letters, digits, '.', '_' and '-'", file=sys.stderr)
        return 2
    files, left_out = collect()
    if not (KIT / "install.py").is_file() or not files:
        print("build_zip.py: this does not look like the kit folder", file=sys.stderr)
        return 2
    if args.deny_words:
        hits = deny_hits(files, args.deny_words)
        if hits:
            print("build_zip.py: denied words found, no zip written:", file=sys.stderr)
            for h in hits:
                print(f"  {h}", file=sys.stderr)
            return 1

    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    target = out / f"agent-board-kit-{version}.zip"
    top = f"agent-board-kit-{version}"
    tmp = target.with_suffix(".zip.part")
    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for rel in files:
            z.write(KIT / rel, f"{top}/{rel.as_posix()}")
    tmp.replace(target)

    print(f"wrote {target.as_posix()} ({len(files)} files)")
    if args.list:
        for rel in files:
            print(f"  + {rel.as_posix()}")
    if left_out:
        print("left out:")
        for item in left_out:
            print(f"  - {item}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
