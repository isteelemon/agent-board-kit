#!/usr/bin/env bash
# board-role-rules.sh - loads the rules of a board role into a new Claude session.
#
# Run by the SessionStart hook (see claude/settings.hooks.json; it also fires after /clear and on resume).
# Whatever it prints is added to Claude's context, so the agent that takes over the manager terminal starts
# with the manager's working rules, without memory or a skill.
#
# The role is the herdr label "pickup" of the terminal (read with `hc get $HC_TERMINAL_ID`):
# - pickup=manager  -> prints <board_dir>/manager/MANAGER.md in full (keep that file short)
# - pickup=reviewer -> one line only: its round prompt already says to read REVIEWER.md
# - pool workers, unlabelled terminals and sessions outside herdr -> nothing
#
# Config: board_dir and owner_name from ~/.agent-board/config.json (AGENT_BOARD_CONFIG overrides the path),
# read with the Python in AGENT_BOARD_PYTHON (set by the hook command; falls back to "python").
# No config, no Python or no role: prints nothing and exits 0. This hook never fails a session.
#
# Test: BOARD_ROLE=manager AGENT_BOARD_CONFIG=/path/to/config.json bash board-role-rules.sh </dev/null

cat >/dev/null   # hook payload on stdin, not needed

role="$BOARD_ROLE"
if [ -z "$role" ] && [ -n "$HC_TERMINAL_ID" ] && command -v hc >/dev/null 2>&1; then
  role=$(hc get "$HC_TERMINAL_ID" 2>/dev/null | sed -n 's/.*"pickup":"\([a-z]*\)".*/\1/p')
fi
case "$role" in
  manager|reviewer) ;;
  *) exit 0 ;;
esac

# Config: prints board_dir and owner_name, one per line; prints nothing if not configured.
cfg=$("${AGENT_BOARD_PYTHON:-python}" -I -c '
import json, os, sys
p = os.environ.get("AGENT_BOARD_CONFIG") or os.path.join(os.path.expanduser("~"), ".agent-board", "config.json")
try:
    with open(p, encoding="utf-8") as f:
        c = json.load(f)
except Exception:
    sys.exit(0)
board = str(c.get("board_dir") or "").replace("\\", "/").rstrip("/")
if not board:
    sys.exit(0)
owner = str(c.get("owner_name") or "").strip() or "the board owner"
sys.stdout.buffer.write((board + "\n" + owner + "\n").encode("utf-8"))
' 2>/dev/null | tr -d '\r')
[ -n "$cfg" ] || exit 0
{ IFS= read -r BOARD; IFS= read -r OWNER; } <<EOF
$cfg
EOF

case "$role" in
  manager)
    f="$BOARD/manager/MANAGER.md"
    if [ -f "$f" ]; then
      echo "This terminal has the board role MANAGER (herdr label pickup=manager). Your role rules follow,"
      echo "loaded from $f. They override general habits; $OWNER's feedback on how you work goes into that file."
      echo
      cat "$f"
    else
      echo "This terminal has the board role MANAGER, but $f is missing. Tell $OWNER."
    fi
    ;;
  reviewer)
    echo "This terminal has the board role REVIEWER (pickup=reviewer). Rules: $BOARD/manager/REVIEWER.md (each review round prompt loads them)."
    ;;
esac
exit 0
