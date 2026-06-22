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

# Write state file using python3 for safe JSON encoding
python3 -c "
import json, sys, time
data = {
    'session_id': sys.argv[1],
    'state':      sys.argv[2],
    'ts':         int(time.time()),
    'cwd':        sys.argv[3],
}
print(json.dumps(data))
" "$SESSION_ID" "$STATE" "$CWD" > "$SESSION_FILE"
