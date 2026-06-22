# Claude Bongo

A GNOME Shell extension that shows an animated bongo cat in the top bar for each active Claude Code session.

## How it works

```
Claude Code session
      |
      | fires hook events (SessionStart, UserPromptSubmit, Stop, SessionEnd)
      v
hooks/bongo-event.sh <idle|tapping|done|remove>
      |
      | writes/removes ~/.local/share/claude-bongo/sessions/<session_id>.json
      v
GNOME Shell extension (Gio.FileMonitor)
      |
      | reacts to file changes - no polling, no daemon, no network calls
      v
Top-bar bongo cat icon, one per session, animated while Claude is thinking
```

State transitions:

- `SessionStart` -> idle cat (arms at rest)
- `UserPromptSubmit` -> tapping cat (arms alternate at 300 ms)
- `Stop` -> done cat (arms raised)
- `SessionEnd` -> icon removed; button hidden when no sessions remain

Multiple concurrent sessions each get their own icon. Stale sessions (last update older than 6 hours) are pruned automatically on startup and on each file event.

## Requirements

- GNOME Shell 45 or later
- Python 3 (used by the hook script for JSON parsing)
- Claude Code with hooks support

## Installation

```bash
git clone <this-repo> claude-bongo
cd claude-bongo
bash install.sh
```

Then restart GNOME Shell:

- **X11:** Press `Alt+F2`, type `r`, press `Enter`
- **Wayland:** Log out and log back in

## Viewing logs

Stream extension logs from the journal:

```bash
journalctl --user -f | grep claude-bongo
```

Or filter by GNOME Shell with verbose output:

```bash
journalctl --user -f _COMM=gnome-shell
```

On X11 you can also open Looking Glass (GNOME Shell's built-in debugger) with `Alt+F2` -> `lg`, then switch to the Errors tab.

## Uninstalling

```bash
# Remove extension
rm -rf ~/.local/share/gnome-shell/extensions/claude-bongo

# Remove hook script and sessions
rm -rf ~/.local/share/claude-bongo

# Remove hooks from Claude Code settings
# Edit ~/.claude/settings.json and remove the bongo-event.sh entries
# under hooks.SessionStart, hooks.UserPromptSubmit, hooks.Stop, hooks.SessionEnd

# Disable (if still listed)
gnome-extensions disable claude-bongo 2>/dev/null || true

# Restart GNOME Shell (see above)
```

## Troubleshooting

**No icon appears after install**

- Restart GNOME Shell (the extension only loads after a shell restart).
- Run `gnome-extensions list --enabled | grep claude-bongo` to confirm it is enabled.
- Check logs: `journalctl --user -f | grep claude-bongo`

**Icon appears but does not animate**

- Confirm the hook script is executable: `ls -la ~/.local/share/claude-bongo/hooks/bongo-event.sh`
- Start a Claude Code session and submit a prompt. Check that a session file appears: `ls ~/.local/share/claude-bongo/sessions/`
- If the directory is empty, the hook is not firing. Check `~/.claude/settings.json` for the hook entries.

**Hook script errors**

- The script requires `python3` on `$PATH`. Verify with `python3 --version`.
- Run the script manually to test: `echo '{"session_id":"test","cwd":"/tmp"}' | ~/.local/share/claude-bongo/hooks/bongo-event.sh idle`
- Then check: `cat ~/.local/share/claude-bongo/sessions/test.json`

**Extension not loading after restart**

- Check for syntax errors: `journalctl --user -b | grep -i "claude-bongo\|gnome-shell.*error"`
- Confirm GNOME Shell version is 45+: `gnome-shell --version`
