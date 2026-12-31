// Alt+Tab on floppy disks: each window on the label of one, in three layouts.
// It keeps GNOME's own switcher underneath: that handles holding Alt, quick
// taps, scrolling and closing. If this one fails to open, GNOME's takes over
// for that key press.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {SwitcherPopup} from 'resource:///org/gnome/shell/ui/switcherPopup.js';

import {isDark} from './look.js';
import {NameTag} from './nametag.js';

const NAMES = ['switch-applications', 'switch-applications-backward', 'switch-windows', 'switch-windows-backward'];
const FORWARD = [Meta.KeyBindingAction.SWITCH_APPLICATIONS, Meta.KeyBindingAction.SWITCH_WINDOWS];
const BACKWARD = [Meta.KeyBindingAction.SWITCH_APPLICATIONS_BACKWARD, Meta.KeyBindingAction.SWITCH_WINDOWS_BACKWARD];
const STAGE = [1500, 800], DISK = [760, 791], PICTURE = [101, 94, 552, 346];
const COLOURS = ['ice', 'coral', 'ink', 'teal', 'mint'];
const MOVE_MS = 200, EJECT_MS = 120;
const TAG = {drive: [372, 702], row: [470, 650], box: [920, 560]};
const SLOT = [370, 14, 760, 512], DRIVE = [129, 255, 1228, 346]; // the drive's own slot is at the end of SLOT
const AROUND = 2, BEHIND = 4; // disks shown on each side, and behind the front one

// Where a disk goes, in the row or the box, when it is d places after the
// chosen one: [x, y, size], or null when it is out of sight.
const PLACES = {
    row: (d, n) => {
        const side = d > n / 2 ? d - n : d, far = Math.abs(side);
        return far > AROUND ? null
            : [far ? Math.sign(side) * (409 + (far - 1) * 229) : 0, -70, far ? 0.28 : 0.74];
    },
    box: d => d > BEHIND ? null : [-150, 106 - 56 * d, 0.7 * (1 - 0.03 * d)],
};

// The same windows, in the same order, as GNOME's switcher.
function windowsFor(workspace) {
    return global.display.get_tab_list(Meta.TabList.NORMAL_ALL, workspace)
        .map(w => w.is_attached_dialog() ? w.get_transient_for() : w)
        .filter((w, i, all) => !w.skip_taskbar && all.indexOf(w) === i);
}

const Floppies = GObject.registerClass({
    Signals: {
        'item-activated': {param_types: [GObject.TYPE_INT]},
        'item-entered': {param_types: [GObject.TYPE_INT]},
        'item-removed': {param_types: [GObject.TYPE_INT]},
    },
}, class SoftClubFloppies extends St.Widget {
    // onJump(i) runs when an app icon under the drive is clicked.
    _init(windows, layout, dark, k, onJump) {
        super._init({style: `font-size: ${Math.round(16 * k)}px;`});
        this._k = k;
        this._layout = layout;
        this._drive = layout === 'drive';
        this._at = -1;
        this._onJump = onJump;
        this.set_size(...this._px(STAGE));
        if (this._drive) {
            this._put(this, new St.Widget({
                style_class: `softclub-floppy-drive ${dark ? 'dark' : 'silver'}`,
            }), DRIVE);
        }
        // In the drive, the part of a disk below the slot is cut off.
        this._disks = this._put(this, new St.Widget({clip_to_allocation: this._drive}),
            this._drive ? SLOT : [0, 0, ...STAGE]);
        this.items = windows.map(window => this._disk(window));
        this._placeIcons();
        this._name = new NameTag(k);
        this._name.set_position(...this._px(TAG[layout]));
        this.add_child(this._name);
    }

    _px(values) {
        return values.map(v => Math.round(v * this._k));
    }

    _put(parent, actor, box) {
        const [x, y, w, h] = this._px(box);
        actor.set_position(x, y);
        actor.set_size(w, h);
        parent.add_child(actor);
        return actor;
    }

    _disk(window) {
        const app = Shell.WindowTracker.get_default().get_window_app(window);
        const name = app?.get_name() ?? window.get_title() ?? '';
        const colour = COLOURS[[...app?.get_id() ?? name]
            .reduce((n, c) => (n * 31 + c.codePointAt(0)) % 997, 7) % COLOURS.length];
        const body = new St.Widget();
        const disk = this._put(this._disks, new St.Button({accessible_name: name, child: body, visible: false}),
            [this._drive ? 0 : 370, 0, ...DISK]);
        disk.window = window;
        disk.set_pivot_point(0.5, 0.5);
        disk.connect('clicked', () => this.emit('item-activated', this.items.indexOf(disk)));
        if (!this._drive) {
            this._put(body, new St.Widget({style_class: 'softclub-floppy-shade'}), [8, 8, 744, 775]);
            // A small copy looks smooth on the small disks; the large one fades in over it.
            this._put(body, new St.Widget({style_class: `softclub-floppy-small ${colour}`}), [0, 0, ...DISK]);
        }
        disk.large = this._put(body, new St.Widget({style_class: `softclub-floppy ${colour}`}), [0, 0, ...DISK]);

        const title = new St.Label({
            style_class: 'softclub-floppy-title', text: name, x_expand: true, y_align: Clutter.ActorAlign.CENTER,
        });
        title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const head = new St.BoxLayout({style_class: 'softclub-floppy-head'});
        const icon = app?.create_icon_texture(Math.round(42 * this._k));
        if (icon)
            head.add_child(icon);
        head.add_child(title);
        this._put(body, head, [101, 22, 552, 58]);

        const source = window.get_compositor_private();
        if (source) {
            const [sw, sh] = source.get_size(), [x, y, w, h] = PICTURE.map(v => v * this._k);
            const fit = Math.min(this._k, w / sw, h / sh);
            const picture = new Clutter.Clone({source, width: sw * fit, height: sh * fit});
            picture.set_position(Math.round(x + (w - sw * fit) / 2), Math.round(y + (h - sh * fit) / 2));
            body.add_child(picture);
        }

        if (this._drive) {
            disk.icon = new St.Button({style_class: 'softclub-floppy-app', accessible_name: `Switch to ${name}`});
            disk.app = app;
            disk.icon.connect('clicked', () => this._onJump(this.items.indexOf(disk)));
            this.add_child(disk.icon);
        }
        window.connectObject('unmanaged', () => this._remove(disk), disk);
        return disk;
    }

    // One icon for each window, smaller when there are many.
    _placeIcons() {
        if (!this._drive)
            return;
        const step = Math.min(66, 760 / this.items.length), size = Math.max(12, step - 10);
        this.items.forEach((disk, i) => {
            const [x, y, w] = this._px([370 + i * step, 620, size]);
            disk.icon.set_position(x, y);
            disk.icon.set_size(w, w);
            if (disk.iconSize !== w) {
                disk.iconSize = w;
                disk.icon.child = disk.app?.create_icon_texture(Math.round(w * 0.74)) ?? null;
            }
        });
    }

    _remove(disk) {
        const n = this.items.indexOf(disk);
        if (n < 0)
            return;
        this.items.splice(n, 1);
        disk.icon?.destroy();
        disk.destroy();
        this._placeIcons();
        const later = n > this._at, shown = this._at;
        this._at = -1; // the others have moved up: lay them out afresh
        this.emit('item-removed', n);
        if (later && this.items.length)
            this.highlight(shown);
    }

    highlight(at) {
        const was = this._at, count = this.items.length;
        this._at = at;
        if (was !== at) {
            this.items.forEach((disk, i) => {
                if (this._drive)
                    this._swap(disk, i === at, was < 0);
                else
                    this._move(disk, (i - at + count) % count, count, was < 0);
            });
            this._order();
        }
        this._name.setText(this.items[at]?.window.get_title() ?? '', `Window ${at + 1} of ${count}`);
    }

    // The nearest disk is drawn last, on top.
    _order() {
        const depth = disk => this._drive ? Number(disk !== this.items[this._at]) : disk.far ?? Infinity;
        for (const disk of [...this.items].sort((a, b) => depth(b) - depth(a)))
            this._disks.set_child_above_sibling(disk, null);
    }

    // In the drive: the old disk drops into the slot and the new one comes up.
    _swap(disk, on, now) {
        const away = SLOT[3] * this._k;
        disk.icon[on ? 'add_style_class_name' : 'remove_style_class_name']('on');
        if (!on && !disk.visible)
            return;
        const fresh = !disk.visible;
        disk.remove_all_transitions();
        disk.visible = true; // hidden things jump instead of moving
        if (now) {
            disk.translation_y = on ? 0 : away;
            disk.visible = on;
            return;
        }
        if (fresh)
            disk.translation_y = away;
        disk.ease({
            translation_y: on ? 0 : away, duration: on ? MOVE_MS : EJECT_MS, delay: on ? EJECT_MS / 2 : 0,
            mode: on ? Clutter.AnimationMode.EASE_OUT_CUBIC : Clutter.AnimationMode.EASE_IN_QUAD,
            onStopped: finished => {
                if (finished && !on)
                    disk.visible = false;
            },
        });
    }

    // In the row and the box: slide to the new place. A disk that goes round
    // from one end to the other, or was out of sight, fades in there.
    _move(disk, d, count, now) {
        const place = PLACES[this._layout](d, count), before = disk.place;
        const side = this._layout === 'row' && d > count / 2 ? d - count : d;
        const jump = now || !before || Math.abs(side - disk.side) > 1;
        disk.place = place;
        disk.side = side;
        disk.far = place ? Math.abs(side) : Infinity;
        disk.remove_all_transitions();
        disk.large.remove_all_transitions();
        if (!place) {
            disk.visible = false;
            return;
        }
        disk.visible = true;
        const [x, y] = this._px(place), [, , size] = place;
        const goal = {translation_x: x, translation_y: y, scale_x: size, scale_y: size};
        const large = side || this._layout === 'box' && d ? 0 : 255;
        if (jump) {
            disk.set({...goal, opacity: now ? 255 : 0});
            disk.large.opacity = large;
        }
        if (now)
            return;
        disk.ease({...goal, opacity: 255, duration: MOVE_MS, mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
        disk.large.ease({opacity: large, duration: MOVE_MS, mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
    }
});

const FloppySwitcher = GObject.registerClass(
class SoftClubFloppySwitcher extends SwitcherPopup {
    _init(windows, layout, dark, k) {
        super._init();
        this.add_style_class_name('softclub-cases');
        this._switcherList = new Floppies(windows, layout, dark, k, i => this._select(i));
        this._items = this._switcherList.items;
    }

    _keyPressHandler(keysym, action) {
        if (FORWARD.includes(action) || keysym === Clutter.KEY_Right)
            this._select(this._next());
        else if (BACKWARD.includes(action) || keysym === Clutter.KEY_Left)
            this._select(this._previous());
        else if ([Clutter.KEY_w, Clutter.KEY_W, Clutter.KEY_F4].includes(keysym))
            this._items[this._selectedIndex]?.window.delete(global.get_current_time());
        else
            return Clutter.EVENT_PROPAGATE;
        return Clutter.EVENT_STOP;
    }

    _finish(timestamp) {
        const window = this._items[this._selectedIndex]?.window;
        if (window)
            Main.activateWindow(window);
        super._finish(timestamp);
    }
});

export class FloppyKeys {
    constructor(settings) {
        this._settings = settings;
        this._gnome = new Gio.Settings({schema_id: 'org.gnome.shell.app-switcher'});
        this._settings.connectObject('changed::case-switcher', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        const on = this._settings.get_boolean('case-switcher');
        if (on === !!this._on)
            return;
        this._on = on;
        const wm = Main.wm;
        const handler = on ? (...args) => this._start(...args) : wm._startSwitcher.bind(wm);
        for (const name of NAMES)
            wm.setCustomKeybindingHandler(name, Shell.ActionMode.NORMAL, handler);
    }

    _start(display, window, event, binding) {
        let popup;
        try {
            const m = Main.layoutManager.primaryMonitor;
            const workspace = this._gnome.get_boolean('current-workspace-only')
                ? global.workspace_manager.get_active_workspace() : null;
            const k = Math.min(1, (m.width - 40) / STAGE[0], (m.height - 80) / STAGE[1]);
            Main.wm._workspaceSwitcherPopup?.destroy();
            popup = new FloppySwitcher(windowsFor(workspace), this._settings.get_string('switcher-layout'),
                isDark(this._settings), k);
            if (!popup.show(binding.is_reversed(), binding.get_name(), binding.get_mask()))
                popup.destroy();
        } catch (error) {
            console.log(`Soft Club floppies: ${error.message}`);
            popup?.destroy();
            Main.wm._startSwitcher(display, window, event, binding);
        }
    }

    destroy() {
        this._settings.disconnectObject(this);
        if (this._on) {
            for (const name of NAMES)
                Main.wm.setCustomKeybindingHandler(name, Shell.ActionMode.NORMAL, Main.wm._startSwitcher.bind(Main.wm));
        }
        this._on = false;
        this._settings = this._gnome = null;
    }
}
