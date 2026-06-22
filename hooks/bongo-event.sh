#!/usr/bin/env bash
# Invoked by Claude Code hooks: bongo-event.sh <idle|tapping|done|remove>
# Reads hook JSON payload from stdin, writes/removes a session state file.

set -euo pipefail

STATE="${1:-idle}"
SESSIONS_DIR="$HOME/.local/share/claude-bongo/sessions"

mkdir -p "$SESSIONS_DIR"

# Capture stdin once
PAYLOAD="$(cat)"

if [ -z "$PAYLOAD" ]; then
    exit 0
fi

# Extract session_id and cwd from the JSON payload
SESSION_ID="$(printf '%s' "$PAYLOAD" | python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
    print(d.get('session_id', ''))
except Exception:
    print('')
" 2>/dev/null)"

CWD="$(printf '%s' "$PAYLOAD" | python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
    print(d.get('cwd', ''))
except Exception:
    print('')
" 2>/dev/null)"

[ -z "$SESSION_ID" ] && exit 0
[ -z "$CWD" ] && CWD="$PWD"

SESSION_FILE="$SESSIONS_DIR/$SESSION_ID.json"

if [ "$STATE" = "remove" ]; then
    rm -f "$SESSION_FILE"
    exit 0
fi

# Walk the process tree to find the terminal emulator's PID.
# Ancestry is typically: terminal -> bash -> node (claude) -> bash -> this script.
# The extension uses this PID to raise the exact window via the Mutter Meta API.
KNOWN_TERMS='gnome-terminal-server|gnome-terminal|kgx|konsole|alacritty|kitty|wezterm|foot|xterm|ptyxis|blackbox|tilix|xfce4-terminal|ghostty'
TERM_PID=""
_cur=$$
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    _parent="$(ps -o ppid= -p "$_cur" 2>/dev/null | tr -d '[:space:]')"
    [ -z "$_parent" ] || [ "$_parent" = "0" ] || [ "$_parent" = "1" ] && break
    _comm="$(ps -o comm= -p "$_parent" 2>/dev/null | tr -d '[:space:]')"
    if printf '%s' "$_comm" | grep -qE "^($KNOWN_TERMS)$"; then
        TERM_PID="$_parent"
        break
    fi
    _cur="$_parent"
done

# Write state file using python3 for safe JSON encoding
python3 -c "
import json, sys, time
data = {
    'session_id':   sys.argv[1],
    'state':        sys.argv[2],
    'ts':           int(time.time()),
    'cwd':          sys.argv[3],
    'terminal_pid': int(sys.argv[4]) if sys.argv[4] else 0,
}
print(json.dumps(data))
" "$SESSION_ID" "$STATE" "$CWD" "${TERM_PID:-0}" > "$SESSION_FILE"
