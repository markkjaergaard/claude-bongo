#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_ID="claude-bongo"
EXT_DIR="$HOME/.local/share/gnome-shell/extensions/$EXT_ID"
BONGO_DIR="$HOME/.local/share/claude-bongo"
HOOKS_DIR="$BONGO_DIR/hooks"
SESSIONS_DIR="$BONGO_DIR/sessions"
SETTINGS_FILE="$HOME/.claude/settings.json"

echo "Installing Claude Bongo..."
echo

# Check dependencies
if ! command -v gnome-extensions &>/dev/null; then
    echo "Error: gnome-extensions not found. Is GNOME Shell installed?"
    exit 1
fi

if ! command -v python3 &>/dev/null; then
    echo "Error: python3 is required but not found."
    exit 1
fi

# Create directories
mkdir -p "$EXT_DIR" "$HOOKS_DIR" "$SESSIONS_DIR"

# Install hook script
echo "  Installing hook script -> $HOOKS_DIR/bongo-event.sh"
cp "$SCRIPT_DIR/hooks/bongo-event.sh" "$HOOKS_DIR/bongo-event.sh"
chmod +x "$HOOKS_DIR/bongo-event.sh"

# Install extension files
echo "  Installing extension   -> $EXT_DIR/"
cp -r "$SCRIPT_DIR/extension/." "$EXT_DIR/"

# Enable extension
echo "  Enabling extension..."
gnome-extensions enable "$EXT_ID" 2>/dev/null && echo "  Enabled." || echo "  (Will activate after shell restart.)"

# Deep-merge hooks into settings.json (idempotent)
echo "  Merging hooks          -> $SETTINGS_FILE"
python3 - "$SCRIPT_DIR/claude-hooks-snippet.json" "$HOOKS_DIR/bongo-event.sh" "$SETTINGS_FILE" <<'PYTHON'
import json, os, sys, shlex

snippet_path, hook_script, settings_path = sys.argv[1], sys.argv[2], sys.argv[3]

settings = {}
if os.path.exists(settings_path):
    try:
        with open(settings_path) as f:
            settings = json.load(f)
    except Exception:
        pass

with open(snippet_path) as f:
    snippet = json.load(f)

# Patch hook commands with the actual installed script path
for event_entries in snippet.get('hooks', {}).values():
    for entry in event_entries:
        for hook in entry.get('hooks', []):
            if 'command' not in hook:
                continue
            parts = hook['command'].split(None, 1)
            state_arg = parts[1] if len(parts) > 1 else ''
            hook['command'] = (shlex.quote(hook_script) + ' ' + state_arg).strip()

# Deep merge (idempotent: skip any entry whose command already appears)
settings.setdefault('hooks', {})
for event, new_entries in snippet.get('hooks', {}).items():
    settings['hooks'].setdefault(event, [])
    existing_cmds = {
        h.get('command', '')
        for entry in settings['hooks'][event]
        for h in entry.get('hooks', [])
    }
    for new_entry in new_entries:
        new_cmds = {h.get('command', '') for h in new_entry.get('hooks', [])}
        if not (new_cmds & existing_cmds):
            settings['hooks'][event].append(new_entry)

os.makedirs(os.path.dirname(os.path.abspath(settings_path)), exist_ok=True)
with open(settings_path, 'w') as f:
    json.dump(settings, f, indent=2)
    f.write('\n')

print(f'    Written to {settings_path}')
PYTHON

echo
echo "Done! Claude Bongo is installed."
echo
echo "Next steps:"
echo
echo "  Restart GNOME Shell to load the extension:"
echo "    X11:    Press Alt+F2, type 'r', press Enter"
echo "    Wayland: Log out and log back in"
echo
echo "  View extension logs:"
echo "    journalctl --user -f | grep claude-bongo"
echo "    (or on X11 open Looking Glass: Alt+F2 -> 'lg')"
echo
echo "  Once Claude Code sessions start, a bongo cat will appear in your top bar."
