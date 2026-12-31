// Short interface sounds with two levels, chosen from the arrow next to
// "UI Sounds" in quick settings. Nothing runs between events, and switching
// the toggle off removes every hook.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Ornament, PopupBaseMenuItem, PopupMenu, PopupMenuItem, PopupSeparatorMenuItem} from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {QuickMenuToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

const GAP_MS = 120; // one action often fires several events; play only the first
const CLICK_DELAY_MS = 45; // a click waits this long, so a bigger sound can replace it
const ICON = 'audio-speakers-symbolic';
const MODES = [
    ['minimal', 'Minimal', 'Minimal: menus, workspaces, windows'],
    ['full', 'Full', 'Full: also buttons, switches, rows'],
];
const WINDOW_TYPES = [
    Meta.WindowType.NORMAL, Meta.WindowType.DIALOG, Meta.WindowType.MODAL_DIALOG,
];

export class Sounds {
    constructor(extension, settings) {
        this._dir = extension.dir.get_child('sounds');
        this._settings = settings;
        this._toggle = new QuickMenuToggle({
            title: 'UI Sounds', iconName: ICON, toggleMode: true,
        });
        this._toggle.menu.setHeader(ICON, 'UI Sounds', 'Y2K sounds for the desktop');
        this._items = MODES.map(([mode, , text]) => {
            const item = new PopupMenuItem(text);
            item.connect('activate', () => {
                this._settings.set_string('sounds-mode', mode);
                this._settings.set_boolean('ui-sounds', true);
            });
            this._toggle.menu.addMenuItem(item);
            return item;
        });
        this._toggle.menu.addMenuItem(new PopupSeparatorMenuItem());
        this._toggle.menu.addAction('Soft Club settings', () => extension.openPreferences());
        this._settings.bind('ui-sounds', this._toggle, 'checked', Gio.SettingsBindFlags.DEFAULT);
        this._indicator = new SystemIndicator();
        this._indicator.quickSettingsItems.push(this._toggle);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);

        this._settings.connectObject('changed::ui-sounds', () => this._sync(),
            'changed::sounds-mode', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        const mode = this._settings.get_string('sounds-mode');
        MODES.forEach(([name, title], i) => {
            this._items[i].setOrnament(name === mode ? Ornament.CHECK : Ornament.NONE);
            if (name === mode)
                this._toggle.subtitle = title;
        });
        this._stop();
        if (this._settings.get_boolean('ui-sounds'))
            this._start(mode === 'full');
    }

    _start(full) {
        this._last = 0;
        this._links = [];
        const on = (object, signal, callback) =>
            this._links.push([object, object.connect(signal, callback)]);

        on(Main.overview, 'showing', () => this._play('overview-open'));
        on(Main.overview, 'hiding', () => this._play('overview-close'));
        on(global.window_manager, 'switch-workspace', () => this._play('workspace'));
        for (const [signal, sound] of [
            ['map', 'window-open'], ['destroy', 'window-close'],
            ['minimize', 'window-minimize'], ['unminimize', 'window-open'],
            ...full ? [['size-change', 'window-open']] : [],
        ]) {
            on(global.window_manager, signal, (_wm, actor) => {
                if (WINDOW_TYPES.includes(actor.meta_window?.get_window_type()))
                    this._play(sound);
            });
        }

        const play = name => this._play(name);
        this._injections = new InjectionManager();
        for (const [method, sound] of [['open', 'menu-open'], ['close', 'menu-close']]) {
            this._injections.overrideMethod(PopupMenu.prototype, method, original =>
                function (...args) {
                    const before = this.isOpen;
                    const result = original.apply(this, args);
                    if (before !== this.isOpen)
                        play(sound);
                    return result;
                });
        }

        if (full)
            this._filterId = Clutter.Event.add_filter(global.stage, event => this._onEvent(event));
    }

    _stop() {
        if (this._filterId)
            Clutter.Event.remove_filter(this._filterId);
        this._filterId = 0;
        this._cancelClick();
        this._injections?.clear();
        this._injections = null;
        for (const [object, id] of this._links ?? [])
            object.disconnect(id);
        this._links = null;
    }

    // Sees clicks on GNOME's own interface and only listens: it always lets
    // the event through.
    _onEvent(event) {
        const type = event.type();
        if (type !== Clutter.EventType.BUTTON_RELEASE && type !== Clutter.EventType.TOUCH_END)
            return Clutter.EVENT_PROPAGATE;
        let actor = global.stage.get_event_actor(event);
        for (; actor; actor = actor.get_parent()) {
            if (actor instanceof St.Button || actor instanceof PopupBaseMenuItem ||
                actor instanceof Slider || actor instanceof St.Entry) {
                this._click();
                break;
            }
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _click() {
        this._cancelClick();
        this._clickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, CLICK_DELAY_MS, () => {
            this._clickId = 0;
            if (GLib.get_monotonic_time() / 1000 - this._last > GAP_MS)
                this._playFile('click');
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelClick() {
        if (this._clickId)
            GLib.source_remove(this._clickId);
        this._clickId = 0;
    }

    _play(name) {
        const now = GLib.get_monotonic_time() / 1000;
        if (Main.layoutManager._startingUp || now - this._last < GAP_MS)
            return;
        this._cancelClick();
        this._last = now;
        this._playFile(name);
    }

    _playFile(name) {
        global.display.get_sound_player().play_from_file(
            this._dir.get_child(`${name}.ogg`), 'Interface sound', null);
    }

    destroy() {
        this._stop();
        this._settings.disconnectObject(this);
        this._indicator.quickSettingsItems.forEach(item => item.destroy());
        this._indicator.destroy();
        this._indicator = this._toggle = this._items = this._settings = null;
    }
}
