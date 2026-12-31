// Focus timer: a pomodoro clock with a pale green seven-segment screen.
// It redraws once a second, and only while it runs and can be seen; a single
// longer timer waits for the end of the round.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {isDark} from './look.js';
import * as Paint from './paint.js';

const LENGTHS = ['focus-minutes', 'break-minutes', 'long-break-minutes'];
const ROUNDS = 4;

// Kept here so locking the screen, which restarts the extension, does not
// lose the count. left is null for a full round; end is set while running.
const kept = {mode: 0, done: 0, left: null, end: 0};

const seconds = () => GLib.get_monotonic_time() / 1e6;

export class Timer {
    // focus.changed(running) runs when a round of focus starts or stops;
    // focus.held() is how many messages wait, focus.take() also clears that.
    constructor(card, settings, focus) {
        this._settings = settings;
        this._focus = focus;
        this._live = false;
        const holder = new St.Widget();
        this._area = new St.DrawingArea();
        this._area.connect('repaint', () => {
            const cr = this._area.get_context();
            Paint.timer(cr, {mode: kept.mode, done: kept.done, seconds: Math.ceil(this._left()),
                held: this.focusing ? this._focus.held() : 0},
                this._scale, this._dark);
            cr.$dispose();
        });
        holder.add_child(this._area);
        this._holder = holder;
        this._buttons = [
            ['media-playback-start-symbolic', 'Start', () => this._toggle()],
            ['media-skip-forward-symbolic', 'Skip to the next one', () => this._skip()],
            ['object-rotate-left-symbolic', 'Reset', () => this._reset()],
        ].map(([icon, name, act]) => {
            const button = new St.Button({
                style_class: 'softclub-button', accessible_name: name, can_focus: true,
                child: new St.Icon({icon_name: icon}),
            });
            button.connect('clicked', act);
            holder.add_child(button);
            return button;
        });
        card.add_child(holder);
    }

    sync(scale) {
        this.on = this._settings.get_boolean('show-timer');
        this._scale = scale;
        this._dark = isDark(this._settings, 'timer-finish');
        const size = Paint.timerSize(scale);
        this._holder.set_size(...size);
        this._area.set_size(...size);
        Paint.timerButtons(scale).forEach(([x, y, w, h], i) => {
            this._buttons[i].set_position(x, y);
            this._buttons[i].set_size(w, h);
        });
        if (!this.on)
            this._reset(); // a hidden timer should not ring
        else
            this._changed();
    }

    // Called when the card comes into sight or is covered.
    setLive(live) {
        if (live === this._live)
            return;
        this._live = live;
        this._changed();
    }

    get focusing() {
        return this.on && kept.mode === 0 && kept.end > 0;
    }

    redraw() {
        this._area.queue_repaint();
    }

    _full() {
        return this._settings.get_int(LENGTHS[kept.mode]) * 60;
    }

    _left() {
        return kept.end ? Math.max(0, kept.end - seconds()) : kept.left ?? this._full();
    }

    _toggle() {
        if (kept.end) {
            kept.left = this._left();
            kept.end = 0;
        } else {
            kept.end = seconds() + this._left();
        }
        this._changed();
    }

    _reset() {
        kept.end = 0;
        kept.left = null;
        this._changed();
    }

    _next() {
        if (kept.mode === 0) {
            kept.done = Math.min(ROUNDS, kept.done + 1);
            kept.mode = kept.done === ROUNDS ? 2 : 1;
        } else {
            if (kept.mode === 2)
                kept.done = 0;
            kept.mode = 0;
        }
        kept.left = null;
    }

    _skip() {
        this._next();
        if (kept.end)
            kept.end = seconds() + this._full();
        this._changed();
    }

    _finish() {
        this._next();
        const again = this._settings.get_boolean('timer-auto');
        kept.end = again ? seconds() + this._full() : 0;
        const minutes = this._full() / 60;
        const length = `${minutes} minute${minutes === 1 ? '' : 's'}`;
        const count = this._focus.take();
        const held = count ? `. ${count} message${count === 1 ? '' : 's'} came in` : '';
        this._focus.changed(this.focusing);
        const [title, body] = kept.mode
            ? ['Focus is over', `Take a ${kept.mode === 2 ? 'long ' : ''}break of ${length}${held}`]
            : ['Break is over', `Next is ${length} of focus`];
        const chime = this._settings.get_boolean('timer-chime');
        const source = MessageTray.getSystemSource();
        const note = new MessageTray.Notification({
            source, title, body, isTransient: true,
            forFeedback: this.focusing, // or focus mode would hold this one too
        });
        note._softclubQuiet = chime; // the chime replaces the pager's beep
        if (count)
            note.connect('activated', () => this._focus.read());
        source.addNotification(note);
        if (chime) {
            global.display.get_sound_player().play_from_file(
                Gio.File.new_for_path('/usr/share/sounds/freedesktop/stereo/complete.oga'),
                'Focus timer', null);
        }
        this._changed();
    }

    _changed() {
        this._stop();
        const [play] = this._buttons;
        play.child.icon_name = kept.end
            ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._focus.changed(this.focusing);
        play.accessible_name = kept.end ? 'Pause' : 'Start';
        this._area.queue_repaint();
        if (!kept.end)
            return;
        this._endId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.ceil(this._left() * 1000) + 20, () => {
            this._endId = 0;
            this._finish();
            return GLib.SOURCE_REMOVE;
        });
        if (this._live)
            this._queueTick();
    }

    // Wakes just after the shown second changes.
    _queueTick() {
        const part = this._left() % 1;
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.round((part || 1) * 1000) + 10, () => {
            this._area.queue_repaint();
            this._queueTick();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stop() {
        for (const id of [this._endId, this._tickId]) {
            if (id)
                GLib.source_remove(id);
        }
        this._endId = this._tickId = 0;
    }

    destroy() {
        this._stop();
        this._area = this._holder = this._buttons = null;
    }
}
