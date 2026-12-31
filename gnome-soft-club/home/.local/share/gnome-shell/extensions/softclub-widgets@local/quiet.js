// Spotify brings its window to the front whenever it is handed a link. For a
// few seconds after a record is picked, this puts everything back before the
// next frame is drawn, so the music simply starts.
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const isSpotify = window => !!window &&
    (Shell.WindowTracker.get_default().get_window_app(window)?.get_id() === 'spotify.desktop' ||
    /^spotify$/i.test(window.get_wm_class() ?? ''));

export class Quiet {
    // Starts watching for the given time. With starting set, Spotify is only
    // being opened: its first window is tucked away and the watch ends there.
    start(ms, {starting = false} = {}) {
        this.stop();
        const display = global.display, focus = display.focus_window;
        if (isSpotify(focus))
            return; // it is what you are looking at; leave it alone
        this._back = focus;
        this._starting = starting;
        this._space = global.workspace_manager.get_active_workspace();
        this._known = new Map(global.get_window_actors().map(actor => actor.meta_window)
            .filter(isSpotify).map(window => [window, window.minimized]));
        display.connectObject('notify::focus-window', () => {
            if (isSpotify(display.focus_window))
                this._later(display.focus_window);
        }, 'window-created', (_display, window) => {
            // A new window has no name yet; it does once it is on screen.
            window.connectObject('shown', () => isSpotify(window) && this._later(window), this);
            (this._fresh ??= new Set()).add(window);
        }, this);
        this._endId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._endId = 0;
            this.stop();
            return GLib.SOURCE_REMOVE;
        });
    }

    _later(window) {
        this._pending = window;
        this._laterId ||= global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._laterId = 0;
            this._tuckAway(this._pending);
            return GLib.SOURCE_REMOVE;
        });
    }

    _tuckAway(window) {
        this._pending = null;
        if (!window?.get_compositor_private())
            return;
        const time = global.get_current_time(), seen = this._known.get(window);
        if (!this._space.active)
            this._space.activate(time);
        if (seen === false) {
            window.lower();
        } else {
            Main.wm.skipNextEffect(window.get_compositor_private());
            window.minimize();
        }
        if (this._back?.get_compositor_private() && !this._back.minimized)
            this._back.activate(time);
        if (this._starting)
            this.stop();
    }

    stop() {
        if (this._endId)
            GLib.source_remove(this._endId);
        if (this._laterId)
            global.compositor.get_laters().remove(this._laterId);
        this._endId = this._laterId = 0;
        global.display.disconnectObject(this);
        this._fresh?.forEach(window => window.disconnectObject(this));
        this._fresh = this._known = this._back = this._space = this._pending = null;
    }
}
