// The parts that restyle GNOME itself: the volume and brightness pop-up,
// the wallpaper by time of day, and the mouse pointer.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {timeOfDay} from './look.js';
import * as Paint from './paint.js';

// Stands in for the pop-up's plain bar, so it answers to the same names.
const SegmentLevel = GObject.registerClass({
    Properties: {
        'value': GObject.ParamSpec.double('value', null, null,
            GObject.ParamFlags.READWRITE, 0, 2, 0),
    },
}, class SegmentLevel extends St.DrawingArea {
    _init() {
        this._value = 0;
        this._max = 1;
        super._init();
        this.set_size(...Paint.LEVEL_SIZE);
    }

    get value() {
        return this._value;
    }

    set value(value) {
        value = Math.max(0, Math.min(value ?? 0, this._max));
        if (value === this._value)
            return;
        this._value = value;
        this.notify('value');
        this.queue_repaint();
    }

    get maximum_value() {
        return this._max;
    }

    set maximum_value(max) {
        this._max = Math.max(max ?? 1, 1);
        this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        Paint.level(cr, this._value, this._max);
        cr.$dispose();
    }
});

export class VolumeBar {
    constructor(settings) {
        this._settings = settings;
        this._swapped = new Map();
    }

    // Safe to call again: screens can come and go.
    sync() {
        if (!this._settings.get_boolean('show-osd')) {
            this.destroy();
            return;
        }
        for (const osd of Main.osdWindowManager._osdWindows ?? []) {
            if (!osd?._vbox || !osd._level || this._swapped.has(osd))
                continue;
            const plain = osd._level;
            const level = new SegmentLevel();
            level.visible = plain.visible;
            osd._vbox.replace_child(plain, level);
            osd._level = level;
            osd.connectObject('destroy', () => {
                this._swapped.delete(osd);
                plain.destroy();
            }, this);
            this._swapped.set(osd, [plain, level]);
        }
    }

    destroy() {
        for (const [osd, [plain, level]] of this._swapped) {
            osd.disconnectObject(this);
            level.remove_all_transitions();
            plain.visible = level.visible;
            osd._vbox.replace_child(level, plain);
            osd._level = plain;
            level.destroy();
        }
        this._swapped.clear();
    }
}

// Remembers what was set before, and puts it back when switched off. If the
// value is changed somewhere else, such as GNOME's Settings, that wins and
// the switch turns itself off.
class Borrowed {
    constructor(settings, toggle, target, keys) {
        Object.assign(this, {_settings: settings, _toggle: toggle, _target: target, _keys: keys});
        for (const key of keys) {
            target.connectObject(`changed::${key}`, () => {
                if (!this._writing && settings.get_boolean(toggle) && this._mine &&
                    target.get_string(key) !== this._mine) {
                    this._mine = null;
                    settings.set_strv(`${toggle}-previous`, []);
                    settings.set_boolean(toggle, false);
                }
            }, this);
        }
    }

    // value is null when switched off.
    apply(value) {
        const previous = `${this._toggle}-previous`;
        const now = this._keys.map(key => this._target.get_string(key));
        const saved = this._settings.get_strv(previous);
        this._writing = true;
        if (value) {
            if (!saved.length)
                this._settings.set_strv(previous, now);
            this._keys.forEach((key, i) => now[i] !== value && this._target.set_string(key, value));
            this._mine = value;
        } else if (saved.length) {
            this._keys.forEach((key, i) => this._target.set_string(key, saved[i] ?? saved[0]));
            this._settings.set_strv(previous, []);
            this._mine = null;
        }
        this._writing = false;
    }

    destroy() {
        this._target.disconnectObject(this);
    }
}

export class Photos {
    constructor(settings) {
        this._settings = settings;
        this._borrowed = new Borrowed(settings, 'photos',
            new Gio.Settings({schema_id: 'org.gnome.desktop.background'}),
            ['picture-uri', 'picture-uri-dark']);
    }

    // Called once a minute; GNOME fades between the photos by itself.
    sync() {
        if (!this._settings.get_boolean('photos')) {
            this._borrowed.apply(null);
            return;
        }
        const name = timeOfDay(this._settings);
        const path = this._settings.get_string(`${name}-photo`).replace(/^~/, GLib.get_home_dir());
        if (GLib.file_test(path, GLib.FileTest.EXISTS))
            this._borrowed.apply(GLib.filename_to_uri(path, null));
    }

    destroy() {
        this._borrowed.destroy();
    }
}

export class Pointer {
    constructor(settings) {
        this._settings = settings;
        this._borrowed = new Borrowed(settings, 'silver-cursor',
            new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), ['cursor-theme']);
    }

    sync() {
        this._borrowed.apply(this._settings.get_boolean('silver-cursor') ? 'SoftClub-Silver' : null);
    }

    destroy() {
        this._borrowed.destroy();
    }
}
