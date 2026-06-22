import GObject from 'gi://GObject';
import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const SESSIONS_DIR = `${GLib.get_home_dir()}/.local/share/claude-bongo/sessions`;
const STALE_SECS = 6 * 60 * 60;
const ANIM_MS = 180;

const BongoIndicator = GObject.registerClass(
class BongoIndicator extends PanelMenu.Button {
    _init(extensionPath) {
        super._init(0.0, 'Claude Bongo');
        this._extPath = extensionPath;
        this._sessions = new Map(); // session_id -> {state, cwd, icon}
        this._tapFrame = 0;
        this._animSource = null;

        this._box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        this.add_child(this._box);
        this.visible = false;
    }

    _iconFile(state) {
        const name = state === 'tapping'
            ? (this._tapFrame === 0 ? 'bongo-tap1' : 'bongo-tap2')
            : state === 'done' ? 'bongo-done'
            : 'bongo-idle';
        return Gio.File.new_for_path(`${this._extPath}/icons/${name}.svg`);
    }

    _playMeow() {
        const f = `${this._extPath}/sounds/meow.wav`;
        for (const cmd of [['pw-play', f], ['aplay', f]]) {
            try {
                Gio.Subprocess.new(cmd, Gio.SubprocessFlags.NONE);
                return;
            } catch (_) {}
        }
    }

    upsert(sessionData) {
        const {session_id, state, cwd, terminal_pid = 0, ts = 0} = sessionData;
        const existing = this._sessions.get(session_id);
        const prevState = existing?.state;
        if (existing) {
            existing.state = state;
            existing.cwd = cwd;
            existing.terminal_pid = terminal_pid;
            existing.ts = ts;
            existing.icon.gicon = new Gio.FileIcon({file: this._iconFile(state)});
        } else {
            const icon = new St.Icon({
                gicon: new Gio.FileIcon({file: this._iconFile(state)}),
                style_class: 'bongo-cat-icon',
            });
            this._box.add_child(icon);
            this._sessions.set(session_id, {state, cwd, terminal_pid, ts, icon});
        }
        if (state === 'done' && prevState && prevState !== 'done')
            this._playMeow();
        this._rebuildMenu();
        this.visible = true;
        this._syncAnimation();
    }

    remove(sessionId) {
        const session = this._sessions.get(sessionId);
        if (!session) return;
        session.icon.destroy();
        this._sessions.delete(sessionId);
        this._rebuildMenu();
        this.visible = this._sessions.size > 0;
        this._syncAnimation();
    }

    _relativeTime(ts) {
        if (!ts) return '';
        const secs = Math.floor(GLib.get_real_time() / 1_000_000) - ts;
        if (secs < 60) return `${secs}s`;
        if (secs < 3600) return `${Math.floor(secs / 60)}m`;
        if (secs < 86400) return `${Math.floor(secs / 3600)}h`;
        return `${Math.floor(secs / 86400)}d`;
    }

    _rebuildMenu() {
        this.menu.removeAll();
        for (const [sessionId, s] of this._sessions) {
            const label = GLib.path_get_basename(s.cwd) || s.cwd || '(unknown)';
            const item = new PopupMenu.PopupMenuItem(label);
            item.label.x_expand = true;
            const timeLabel = new St.Label({
                text: this._relativeTime(s.ts),
                style_class: 'bongo-time-label',
            });
            item.add_child(timeLabel);
            item.connect('activate', () => this._focusSession(sessionId, s));
            this.menu.addMenuItem(item);
        }
    }

    _focusSession(sessionId, session) {
        const pid = session.terminal_pid || 0;
        if (pid) {
            const actor = global.get_window_actors().find(a =>
                a.meta_window?.get_pid() === pid
            );
            if (actor) {
                actor.meta_window.activate(global.get_current_time());
                return;
            }
        }
        // Window not found - session is dead, remove it
        console.log(`Claude Bongo: session ${sessionId} window not found, removing`);
        const f = Gio.File.new_for_path(`${SESSIONS_DIR}/${sessionId}.json`);
        try { f.delete(null); } catch (_) {}
        this.remove(sessionId);
    }

    _syncAnimation() {
        const anyTapping = [...this._sessions.values()].some(s => s.state === 'tapping');

        if (anyTapping && this._animSource === null) {
            this._animSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ANIM_MS, () => {
                this._tapFrame ^= 1;
                for (const [, s] of this._sessions) {
                    if (s.state !== 'tapping') continue;
                    s.icon.gicon = new Gio.FileIcon({file: this._iconFile('tapping')});
                }
                if (![...this._sessions.values()].some(s => s.state === 'tapping')) {
                    this._animSource = null;
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!anyTapping && this._animSource !== null) {
            GLib.source_remove(this._animSource);
            this._animSource = null;
        }
    }

    destroy() {
        if (this._animSource !== null) {
            GLib.source_remove(this._animSource);
            this._animSource = null;
        }
        super.destroy();
    }
});

export default class ClaudeBongoExtension extends Extension {
    enable() {
        this._monitor = null;
        this._debounce = new Map();
        this._pruneTimer = null;

        const dir = Gio.File.new_for_path(SESSIONS_DIR);
        try {
            dir.make_directory_with_parents(null);
        } catch (e) {
            if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                console.warn(`Claude Bongo: failed to create sessions dir: ${e.message}`);
        }

        this._indicator = new BongoIndicator(this.path);
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        this._pruneAndScan(dir);

        this._monitor = dir.monitor_directory(Gio.FileMonitorFlags.NONE, null);
        this._monitor.connect('changed', this._onChanged.bind(this));

        // Periodic prune catches sessions whose terminal closed without firing SessionEnd
        this._pruneTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
            this._pruneStale();
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._pruneTimer) {
            GLib.source_remove(this._pruneTimer);
            this._pruneTimer = null;
        }
        if (this._monitor) {
            this._monitor.cancel();
            this._monitor = null;
        }
        for (const t of this._debounce.values())
            GLib.source_remove(t);
        this._debounce.clear();
        this._indicator?.destroy();
        this._indicator = null;
    }

    _pruneAndScan(dir) {
        const now = Math.floor(GLib.get_real_time() / 1_000_000);
        try {
            const iter = dir.enumerate_children(
                'standard::name,standard::type',
                Gio.FileQueryInfoFlags.NONE, null
            );
            let fi;
            while ((fi = iter.next_file(null)) !== null) {
                if (fi.get_file_type() !== Gio.FileType.REGULAR) continue;
                const name = fi.get_name();
                if (!name.endsWith('.json')) continue;
                const f = dir.get_child(name);
                const data = this._readSession(f);
                if (!data) continue;
                const stale = data.ts && (now - data.ts) > STALE_SECS;
                const dead = data.terminal_pid && !this._processRunning(data.terminal_pid);
                if (stale || dead) {
                    try { f.delete(null); } catch (_) {}
                    continue;
                }
                this._indicator.upsert(data);
            }
            iter.close(null);
        } catch (e) {
            console.error(`Claude Bongo: scan error: ${e.message}`);
        }
    }

    _onChanged(_monitor, file, _other, event) {
        const path = file.get_path();
        if (!path?.endsWith('.json')) return;

        if (event === Gio.FileMonitorEvent.DELETED) {
            const id = GLib.path_get_basename(path).slice(0, -5);
            this._indicator?.remove(id);
            return;
        }

        if (event !== Gio.FileMonitorEvent.CREATED &&
            event !== Gio.FileMonitorEvent.CHANGED)
            return;

        if (this._debounce.has(path))
            GLib.source_remove(this._debounce.get(path));

        const t = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._debounce.delete(path);
            const data = this._readSession(file);
            if (data) {
                const now = Math.floor(GLib.get_real_time() / 1_000_000);
                if (data.ts && (now - data.ts) > STALE_SECS) {
                    try { file.delete(null); } catch (_) {}
                } else {
                    this._indicator?.upsert(data);
                }
            }
            this._pruneStale();
            return GLib.SOURCE_REMOVE;
        });
        this._debounce.set(path, t);
    }

    _readSession(file) {
        try {
            const [, bytes] = file.load_contents(null);
            return JSON.parse(new TextDecoder().decode(bytes));
        } catch (_) {
            return null;
        }
    }

    _processRunning(pid) {
        if (!pid) return true;
        return Gio.File.new_for_path(`/proc/${pid}`).query_exists(null);
    }

    _pruneStale() {
        const now = Math.floor(GLib.get_real_time() / 1_000_000);
        const dir = Gio.File.new_for_path(SESSIONS_DIR);
        try {
            const iter = dir.enumerate_children(
                'standard::name,standard::type',
                Gio.FileQueryInfoFlags.NONE, null
            );
            let fi;
            while ((fi = iter.next_file(null)) !== null) {
                if (fi.get_file_type() !== Gio.FileType.REGULAR) continue;
                const name = fi.get_name();
                if (!name.endsWith('.json')) continue;
                const f = dir.get_child(name);
                const data = this._readSession(f);
                if (!data) continue;
                const stale = data.ts && (now - data.ts) > STALE_SECS;
                const dead = data.terminal_pid && !this._processRunning(data.terminal_pid);
                if (stale || dead) {
                    const sessionId = name.slice(0, -5);
                    console.log(`Claude Bongo: pruning session ${sessionId} (stale=${stale} dead=${dead})`);
                    try { f.delete(null); } catch (_) {}
                    this._indicator?.remove(sessionId);
                }
            }
            iter.close(null);
        } catch (_) {}
    }
}
