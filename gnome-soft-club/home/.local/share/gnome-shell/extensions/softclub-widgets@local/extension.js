// Soft Club: everything on the desktop and its switches in one extension.
// This file holds the clock and Spotify card, and moves all cards; the other
// parts are in pieces.js (board, monitor, caption), weather.js, timer.js, pager.js
// (notifications), phone.js (launcher), records.js (vinyl selector), floppy.js (Alt+Tab), topbar.js (icons), notes.js, system.js
// (volume bar, photos, pointer) and sounds.js. While the timer counts a round of
// focus, every other card is hidden. Drag a card to move it, right-click for the
// quick menu. Cards sit behind windows. The record turns at 15 frames a second, and only while music plays, its card
// is in sight and the overview is closed.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {loadInterfaceXML} from 'resource:///org/gnome/shell/misc/fileUtils.js';

import {FloppyKeys} from './floppy.js';
import * as ClockArt from './clockart.js';
import {isDark, use12h} from './look.js';
import {Notes} from './notes.js';
import {Board, Caption, Monitor} from './pieces.js';
import {Pager} from './pager.js';
import {Phone} from './phone.js';
import {Records} from './records.js';
import {Spotify} from './player.js';
import {Sounds} from './sounds.js';
import {Photos, Pointer, VolumeBar} from './system.js';
import {Timer} from './timer.js';
import {TopBarIcons} from './topbar.js';
import {Weather} from './weather.js';

const DEFAULT_X = 56;
const DEFAULT_Y = 80;
const SCALES = {small: 0.8, medium: 1, large: 1.25};
const BAR_WIDTH = 236;
const WIDE_BAR_WIDTH = 322; // lines up with the player below it
const CARD_GAP = 16;
const EDGE = 24;
const CHROME_SIZE = 62;
const BAR_HEIGHT = 10;
const RECORD = 132;
const INFO_WIDTH = 176;
const SPIN_INTERVAL_MS = 66;
const SPIN_SECONDS_PER_TURN = 6;
const DISCHARGING = 2;
const FULL = 4;
const CHARGING = 1;

const Battery = Gio.DBusProxy.makeProxyWrapper(
    loadInterfaceXML('org.freedesktop.UPower.Device'));

export default class SoftClubWidgets extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._cancel = new Gio.Cancellable();
        this._angle = 0;

        this._spotify = new Spotify(() => this._syncPlayer());
        this._pager = new Pager(this, this._settings, () => this._timer.redraw());
        this._build();
        this._buildPieces();
        this._buildMenu();
        this._system = [new VolumeBar(this._settings), new Photos(this._settings),
            new Pointer(this._settings)];
        this._sounds = new Sounds(this, this._settings);
        this._notes = new Notes(this._settings);
        this._phone = new Phone(this._settings, {
            sound: name => this._settings.get_boolean('ui-sounds') && this._sounds._play(name),
            onOpen: () => this._notes.shut(),
        });
        this._floppies = new FloppyKeys(this._settings);
        this._topBar = new TopBarIcons(this._settings, `${this.path}/topbar`);
        this._records = new Records(this._settings, {
            play: uri => this._spotify.playUri(uri), openSettings: () => this._openSettings(),
        });

        // GNOME's own clock object: it wakes once a minute.
        this._clock = new GnomeDesktop.WallClock();
        this._clock.connectObject('notify::clock', () => this._tick(), this);
        this._interface.connectObject('changed::clock-format', () => this._tick(), this);

        this._battery = new Battery(Gio.DBus.system, 'org.freedesktop.UPower',
            '/org/freedesktop/UPower/devices/DisplayDevice', (proxy, error) => {
                if (error || !this._card)
                    return;
                this._batteryId = proxy.connect('g-properties-changed', () => this._syncBattery());
                this._syncBattery();
            }, this._cancel);

        this._settings.connectObject('changed', (_s, key) => {
            if (/-[xy]$/.test(key)) {
                if (this._settings.get_int(key) < 0)
                    this._place(); // reset from the settings window
            } else if (!/-previous$/.test(key)) {
                this._syncAll();
            }
        }, this);
        Main.layoutManager.connectObject('monitors-changed', () => this._syncAll(), this);

        // Anything that can cover or uncover the card.
        const check = () => this._queueCheck();
        Main.overview.connectObject('showing', check, 'hidden', check, this);
        global.display.connectObject('restacked', check, 'grab-op-end', check,
            'notify::focus-window', check, this);
        global.window_manager.connectObject('switch-workspace', check, 'map', check,
            'destroy', check, 'minimize', check, 'unminimize', check,
            'size-changed', check, this);

        this._syncAll();
    }

    // Building

    _build() {
        const vertical = Clutter.Orientation.VERTICAL;
        this._card = this._makeCard('pos');
        this._playerCard = this._makeCard('player');

        this._time = new St.Label({style_class: 'softclub-time'});
        this._suffix = new St.Label({
            style_class: 'softclub-suffix', y_align: Clutter.ActorAlign.END,
        });
        this._timeRow = new St.BoxLayout();
        this._ascii = new St.Label({style_class: 'softclub-ascii'});
        this._chrome = new St.DrawingArea({style_class: 'softclub-chrome'});
        this._chrome.connect('repaint', area => {
            const cr = area.get_context();
            ClockArt.drawChrome(cr, this._timeText, this._chromeSize,
                isDark(this._settings));
            cr.$dispose();
        });
        this._timeRow.add_child(this._time);
        this._timeRow.add_child(this._ascii);
        this._timeRow.add_child(this._chrome);
        this._timeRow.add_child(this._suffix);
        this._date = new St.Label({style_class: 'softclub-date'});

        [this._batteryTrack, this._batteryFill] = this._bar();
        this._status = new St.Label({style_class: 'softclub-status'});
        this._batteryBox = new St.BoxLayout({
            style_class: 'softclub-battery', orientation: vertical, visible: false,
        });
        this._batteryBox.add_child(this._batteryTrack);
        this._batteryBox.add_child(this._status);

        this._card.add_child(this._timeRow);
        this._card.add_child(this._date);
        this._card.add_child(this._batteryBox);
        this._buildPlayer();
        this._card.add_child(this._player);
    }

    _buildPieces() {
        const seen = card => card.visible && !Main.overview.visible && !this._covered(card);
        const board = this._makeCard('board');
        const monitor = this._makeCard('monitor', 'softclub-player-body');
        const caption = this._makeCard('caption', 'softclub-plain');
        const weather = this._makeCard('weather', 'softclub-plain');
        const timer = this._makeCard('timer', 'softclub-player-body');
        this._timer = new Timer(timer, this._settings, {
            changed: on => this._setFocus(on), held: () => this._pager.held,
            take: () => this._pager.take(), read: () => this._pager.read(),
        });
        this._pieces = [
            ['board', board, new Board(board, this._settings, this._interface, () => seen(board))],
            ['monitor', monitor, new Monitor(monitor, this._settings)],
            ['caption', caption, new Caption(caption, this._settings, caption.get_parent())],
            ['weather', weather, new Weather(weather, this._settings, this._interface)],
            ['timer', timer, this._timer],
        ];
    }

    _makeCard(name, style = 'softclub-card') {
        const card = new St.BoxLayout({
            style_class: style, reactive: true,
            orientation: Clutter.Orientation.VERTICAL,
        });
        card._keys = [`${name}-x`, `${name}-y`];
        (this._cards ??= []).push(card);
        Main.layoutManager._backgroundGroup.add_child(card);

        const pan = new Clutter.PanGesture({required_button: Clutter.BUTTON_PRIMARY});
        pan.connect('recognize', () => this._dragStart(card));
        pan.connect('pan-update', () => this._dragMove(pan));
        pan.connect('end', () => this._dragEnd());
        pan.connect('cancel', () => this._dragEnd());
        card.add_action(pan);

        const click = new Clutter.ClickGesture({
            required_button: Clutter.BUTTON_SECONDARY, recognize_on_press: true,
        });
        click.connect('recognize', () => {
            const {x, y} = click.get_coords_abs();
            Main.layoutManager.setDummyCursorGeometry(x, y, 0, 0);
            this._menu.open();
        });
        card.add_action(click);
        return card;
    }

    _bar() {
        const track = new St.Widget({style_class: 'softclub-track'});
        const fill = new St.Widget({style_class: 'softclub-fill'});
        track.add_child(fill);
        return [track, fill];
    }

    _button(icon, name, callback) {
        const button = new St.Button({
            style_class: 'softclub-button', accessible_name: name, can_focus: true,
            child: new St.Icon({icon_name: icon}),
        });
        button.connect('clicked', callback);
        return button;
    }

    _buildPlayer() {
        const vertical = Clutter.Orientation.VERTICAL;
        this._disc = new St.Widget({style_class: 'softclub-disc'});
        this._label = new St.Widget({style_class: 'softclub-label'});
        this._label.set_pivot_point(0.5, 0.5);
        this._shine = new St.Widget({style_class: 'softclub-shine'});
        this._spindle = new St.Widget({style_class: 'softclub-spindle'});
        const stack = new St.Widget();
        stack.add_child(this._disc);
        stack.add_child(this._label);
        stack.add_child(this._shine);
        stack.add_child(this._spindle);
        this._record = new St.Button({
            accessible_name: 'Choose a record', can_focus: true, child: stack,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._record.connect('clicked', () => this._records.open());

        this._title = new St.Label({style_class: 'softclub-title'});
        this._artist = new St.Label({style_class: 'softclub-artist'});
        const text = new St.BoxLayout({orientation: vertical});
        for (const label of [this._title, this._artist]) {
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            text.add_child(label);
        }
        const open = new St.Button({
            accessible_name: 'Open Spotify', can_focus: true, child: text,
            x_align: Clutter.ActorAlign.START,
        });
        open.connect('clicked', () => this._spotify.open());

        [this._songTrack, this._songFill] = this._bar();
        this._songTrack.reactive = true;
        const seek = new Clutter.ClickGesture({required_button: Clutter.BUTTON_PRIMARY});
        seek.connect('recognize', () =>
            this._spotify.seek(Math.min(1, Math.max(0, seek.get_coords().x / this._songTrack.width))));
        this._songTrack.add_action(seek);

        this._play = this._button('media-playback-start-symbolic', 'Play or pause',
            () => this._spotify.playPause());
        this._play.add_style_class_name('play');
        const controls = new St.BoxLayout({style_class: 'softclub-controls'});
        controls.add_child(this._button('media-skip-backward-symbolic', 'Previous song',
            () => this._spotify.previous()));
        controls.add_child(this._play);
        controls.add_child(this._button('media-skip-forward-symbolic', 'Next song',
            () => this._spotify.next()));

        const info = new St.BoxLayout({
            style_class: 'softclub-info', orientation: vertical,
            y_align: Clutter.ActorAlign.CENTER,
        });
        info.add_child(open);
        info.add_child(this._songTrack);
        info.add_child(controls);

        this._player = new St.BoxLayout({style_class: 'softclub-player'});
        this._player.add_child(this._record);
        this._player.add_child(info);
    }

    _buildMenu() {
        const layout = Main.layoutManager;
        this._menu = new PopupMenu.PopupMenu(layout.dummyCursor, 0, St.Side.TOP);
        layout.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();
        this._menuManager = new PopupMenu.PopupMenuManager(this._card);
        this._menuManager.addMenu(this._menu);
        this._choices = [];
        this._switches = [];

        const toggle = (text, key) => {
            const item = new PopupMenu.PopupSwitchMenuItem(text, this._settings.get_boolean(key));
            item.activate = () => item.toggle(); // stay open, to change several things
            item.connect('toggled', (_i, state) => this._settings.set_boolean(key, state));
            this._switches.push([key, item]);
            this._menu.addMenuItem(item);
        };
        const choice = (text, key, options) => {
            const sub = new PopupMenu.PopupSubMenuMenuItem(text);
            for (const [value, label] of options) {
                const item = new PopupMenu.PopupMenuItem(label);
                item.activate = () => this._settings.set_string(key, value);
                this._choices.push([key, value, item]);
                sub.menu.addMenuItem(item);
            }
            this._menu.addMenuItem(sub);
        };
        const line = () => this._menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        toggle('Clock', 'show-clock');
        toggle('Spotify player', 'show-player');
        toggle('Departure board', 'show-board');
        toggle('Weather pass', 'show-weather');
        toggle('Focus timer', 'show-timer');
        toggle('System monitor', 'show-monitor');
        toggle('Caption text', 'show-caption');
        toggle('Pager notifications', 'show-pager');
        toggle('Sticky notes', 'show-notes');
        toggle('Photos by time of day', 'photos');
        toggle('Day and night scenes', 'scenes');
        // Wait for this menu to close and give the keyboard back first.
        this._menu.addAction('Open the flip phone', () => {
            this._openId ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                this._openId = 0;
                this._phone.toggle();
                return GLib.SOURCE_REMOVE;
            });
        });
        line();
        choice('Clock style', 'clock-style',
            [['bold', 'Bold'], ['wide', 'Wide'], ['chrome', 'Chrome'], ['ascii', 'ASCII']]);
        choice('Clock and player size', 'size',
            [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']]);
        choice('Look', 'look', [['silver', 'Silver glass'], ['dark', 'Dark glass']]);
        line();
        toggle('Lock positions', 'locked');
        this._menu.addAction('All settings', () => this._openSettings());
    }

    // GNOME refuses to open the settings twice, so bring an open one forward.
    _openSettings() {
        const open = global.get_window_actors().map(actor => actor.meta_window).find(window =>
            [window.get_gtk_application_id(), window.get_wm_class()].includes('org.gnome.Shell.Extensions'));
        if (open)
            Main.activateWindow(open);
        else
            this.openPreferences();
    }

    // Moving

    _dragStart(card) {
        if (this._settings.get_boolean('locked') || this._drag)
            return;
        this._drag = {card, x: card.x, y: card.y, grab: global.stage.grab(card)};
    }

    _dragMove(pan) {
        if (!this._drag)
            return;
        const {card, x, y} = this._drag;
        const from = pan.get_begin_centroid_abs();
        const to = pan.get_centroid_abs();
        this._moveTo(card, x + to.x - from.x, y + to.y - from.y);
    }

    _dragEnd() {
        if (!this._drag)
            return;
        const {card, grab} = this._drag;
        this._drag = null;
        grab.dismiss();
        this._settings.set_int(card._keys[0], card.x);
        this._settings.set_int(card._keys[1], card.y);
        this._queueCheck();
    }

    _sizeOf(card) {
        const [, width] = card.get_preferred_width(-1);
        const [, height] = card.get_preferred_height(width);
        return [width, height];
    }

    // Keeps the whole card on the monitor it is mostly on.
    _moveTo(card, x, y) {
        const [width, height] = this._sizeOf(card);
        const cx = x + width / 2;
        const cy = y + height / 2;
        const m = Main.layoutManager.monitors.find(o => cx >= o.x && cx < o.x + o.width &&
            cy >= o.y && cy < o.y + o.height) ?? Main.layoutManager.primaryMonitor;
        if (!m)
            return;
        const top = m === Main.layoutManager.primaryMonitor ? Math.max(Main.panel.height, 32) : 0;
        const clamp = (v, low, high) => Math.round(Math.max(low, Math.min(v, Math.max(low, high))));
        card.set_position(
            clamp(x, m.x, m.x + m.width - width),
            clamp(y, m.y + top, m.y + m.height - height));
    }

    _place() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m)
            return;
        const saved = card => card._keys.map(key => this._settings.get_int(key));
        const isSet = ([x, y]) => x >= 0 && y >= 0;

        const main = saved(this._card);
        this._moveTo(this._card, ...isSet(main) ? main : [m.x + DEFAULT_X, m.y + DEFAULT_Y]);

        const player = saved(this._playerCard);
        if (isSet(player)) {
            this._moveTo(this._playerCard, ...player);
        } else {
            // Start next to the clock card: below it, or above if there is no room.
            const [, clockHeight] = this._sizeOf(this._card);
            const [, height] = this._sizeOf(this._playerCard);
            const below = this._card.y + clockHeight + CARD_GAP;
            this._moveTo(this._playerCard, this._card.x,
                below + height <= m.y + m.height ? below : this._card.y - height - CARD_GAP);
        }
        const right = m.x + m.width - EDGE, bottom = m.y + m.height - EDGE;
        const starts = {
            board: (w, _h) => [right - w, m.y + 64],
            monitor: (_w, _h) => [m.x + 32, m.y + 404],
            caption: (_w, h) => [m.x + 44, bottom - h],
            // Under the clock and player, or beside the monitor if that is there.
            timer: (_w, h) => {
                const low = [this._card, this._playerCard].filter(card => card._wanted)
                    .reduce((y, card) => Math.max(y, card.y + this._sizeOf(card)[1]), m.y + 64);
                const [, monitor] = this._pieces[1];
                const x = monitor._wanted
                    ? monitor.x + this._sizeOf(monitor)[0] + CARD_GAP : this._card.x;
                return [x, Math.min(low + CARD_GAP, bottom - h)];
            },
            // Under the departure board, or in its place when that is off.
            weather: (w, _h) => {
                const board = this._pieces[0][1];
                return board._wanted
                    ? [board.x + this._sizeOf(board)[0] - w, board.y + this._sizeOf(board)[1] + CARD_GAP]
                    : [right - w, m.y + 64];
            },
        };
        for (const [name, card] of this._pieces) {
            const at = saved(card);
            this._moveTo(card, ...isSet(at) ? at : starts[name](...this._sizeOf(card)));
        }

        // Backgrounds are rebuilt when monitors change, so stay above them.
        for (const card of this._cards)
            card.get_parent()?.set_child_above_sibling(card, null);
        this._notes.place();
        this._queueCheck();
    }

    // Showing the current state

    _syncAll() {
        const s = this._settings;
        for (const [key, item] of this._switches)
            item.setToggleState(s.get_boolean(key));
        for (const [key, value, item] of this._choices) {
            item.setOrnament(s.get_string(key) === value
                ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        }

        const k = this._scale = SCALES[s.get_string('size')] ?? 1;
        const family = s.get_string('font') === 'michroma' ? 'Michroma' : 'Nimbus Sans';
        // Michroma is much wider, so it needs smaller letters to fit.
        const text = Math.round(16 * k * (family === 'Michroma' ? 0.8 : 1));
        for (const [name, card, piece] of this._pieces) {
            const scale = SCALES[s.get_string(`${name}-size`)] ?? 1;
            card.style = `font-size: ${Math.round(16 * scale)}px;`;
            piece.sync(scale);
            card._wanted = piece.on;
        }
        for (const part of this._system)
            part.sync();
        for (const card of [this._card, this._playerCard])
            card.style = `font-size: ${Math.round(16 * k)}px;`;
        this._dark = isDark(s);
        for (const card of this._cards) {
            if (this._dark)
                card.add_style_class_name('dark');
            else
                card.remove_style_class_name('dark');
        }
        for (const box of [this._date, this._status, this._title, this._artist])
            box.style = `font-family: "${family}", sans-serif;`;
        this._date.style += ` font-size: ${Math.round(text * 1.125)}px;`;
        this._status.style += ` font-size: ${Math.round(text * 0.875)}px;`;
        this._title.style += ` font-size: ${Math.round(text * 1.0625)}px;`;
        this._artist.style += ` font-size: ${Math.round(text * 0.875)}px;`;

        const player = s.get_boolean('show-player');
        // ASCII sits straight on the wallpaper, so the player keeps its glass
        // by moving to its own card.
        const bare = s.get_string('clock-style') === 'ascii';
        const detached = this._detached = bare || s.get_boolean('detached');
        if (bare)
            this._card.add_style_class_name('bare');
        else
            this._card.remove_style_class_name('bare');
        const home = detached ? this._playerCard : this._card;
        if (this._player.get_parent() !== home) {
            this._player.get_parent().remove_child(this._player);
            home.add_child(this._player);
        }
        if (detached)
            this._player.add_style_class_name('alone');
        else
            this._player.remove_style_class_name('alone');

        const px = v => Math.round(v * k);
        this._batteryTrack.set_size(px(player && !detached ? WIDE_BAR_WIDTH : BAR_WIDTH), BAR_HEIGHT);
        this._songTrack.set_size(px(INFO_WIDTH), BAR_HEIGHT);
        this._title.width = this._artist.width = px(INFO_WIDTH);
        const size = px(RECORD);
        const full = s.get_string('cover') === 'full';
        const cover = Math.round(size * (full ? 0.97 : 0.46));
        const hole = px(7);
        this._disc.set_size(size, size);
        this._shine.set_size(size, size);
        this._shine.visible = full; // the photo's own light, laid over the cover
        this._spindle.set_size(hole, hole);
        this._spindle.set_position(Math.round((size - hole) / 2), Math.round((size - hole) / 2));
        this._label.set_size(cover, cover);
        this._label.set_position(Math.round((size - cover) / 2), Math.round((size - cover) / 2));

        const date = s.get_boolean('show-date');
        const battery = s.get_boolean('show-battery');
        const clock = s.get_boolean('show-clock');
        this._timeRow.visible = clock;
        this._date.visible = date;
        this._player.visible = player;
        this._card._wanted = clock || date || battery || (player && !detached);
        this._playerCard._wanted = player && detached;

        this._syncClock();
        this._syncBattery();
        this._syncPlayer();
        this._notes.sync();
        // Measure with everything shown, then hide what focus mode hides.
        for (const card of this._cards)
            card.visible = card._wanted;
        this._place();
        this._showCards(false);
    }

    // While a round of focus runs only the timer stays, and messages wait.
    _setFocus(on) {
        if (on === !!this._focus)
            return;
        this._focus = on;
        this._pager.hold(on);
        if (this._notes)
            this._showCards(true);
    }

    _showCards(fade) {
        const quiet = !!this._focus;
        for (const [name, card, piece] of this._pieces) {
            card._always = name === 'timer';
            piece.hush?.(quiet);
        }
        this._notes.hush(quiet);
        for (const card of this._cards) {
            const show = card._wanted && (!quiet || card._always);
            card.remove_all_transitions();
            if (!fade || !card._wanted) {
                card.opacity = 255;
                card.visible = show;
                continue;
            }
            if (show && !card.visible)
                card.opacity = 0;
            card.visible = true;
            card.ease({
                opacity: show ? 255 : 0, duration: 400, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                    card.visible = show;
                    this._queueCheck();
                },
            });
        }
        this._queueCheck();
    }

    // Once a minute.
    _tick() {
        if (isDark(this._settings) !== this._dark) {
            this._syncAll(); // day turned to night, or back
            return;
        }
        this._syncClock();
        for (const [, , piece] of this._pieces)
            piece.tick?.();
        for (const part of this._system)
            part.sync();
    }

    _syncClock() {
        const now = GLib.DateTime.new_now_local();
        const twelve = use12h(this._settings, this._interface);
        const time = this._timeText = twelve
            ? now.format('%I:%M').replace(/^0/, '') : now.format('%H:%M');

        const style = this._settings.get_string('clock-style');
        this._ascii.visible = style === 'ascii';
        this._chrome.visible = style === 'chrome';
        this._time.visible = !this._ascii.visible && !this._chrome.visible;
        if (style === 'wide')
            this._time.add_style_class_name('wide');
        else
            this._time.remove_style_class_name('wide');
        this._time.text = time;
        if (this._ascii.visible)
            this._ascii.text = ClockArt.ascii(time);
        if (this._chrome.visible) {
            this._chromeSize = Math.round(CHROME_SIZE * this._scale);
            this._chrome.set_size(...ClockArt.measure(time, this._chromeSize));
            this._chrome.queue_repaint();
        }
        this._suffix.text = twelve ? now.format('%p').toLowerCase() : '';
        this._date.text = now.format('%A, %e %B').replace(/ +/g, ' ').toLowerCase();
    }

    _syncBattery() {
        const b = this._battery;
        this._batteryBox.visible = !!b?.IsPresent && this._settings.get_boolean('show-battery');
        this._queueCheck();
        if (!b?.IsPresent)
            return;
        const percent = Math.round(b.Percentage);
        this._setFill(this._batteryTrack, this._batteryFill, percent / 100);
        const seconds = b.State === CHARGING ? b.TimeToFull : b.TimeToEmpty;
        const minutes = Math.round(Number(seconds ?? 0) / 60);
        let text = `battery ${percent}%`;
        if (b.State === FULL)
            text += ', full';
        else if (minutes > 0)
            text += `, ${Math.floor(minutes / 60)}h ${minutes % 60}m ${b.State === CHARGING ? 'to full' : 'left'}`;
        this._status.text = text;
    }

    _setFill(track, fill, fraction) {
        const width = Math.max(BAR_HEIGHT, Math.round(track.width * fraction));
        if (fill.width !== width)
            fill.set_size(width, BAR_HEIGHT);
    }

    _syncPlayer() {
        if (!this._card || !this._spotify)
            return;
        const p = this._spotify;
        this._title.text = (p.running && p.title) || (p.running ? 'nothing playing' : 'spotify is closed');
        this._artist.text = p.running ? p.artist || p.album : 'press play to open it';
        this._play.child.icon_name = p.playing
            ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        const image = p.running && p.cover
            ? `background-image: url("${p.cover}"); background-size: cover;` : '';
        const style = `border-radius: ${Math.ceil(this._label.width / 2)}px; ${image}`;
        if (this._label.style !== style)
            this._label.style = style;
        this._setFill(this._songTrack, this._songFill, p.running ? p.progress : 0);
        this._queueCheck();
    }

    // Animation: runs only when somebody can see it

    _queueCheck() {
        if (this._checkId)
            return;
        this._checkId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._checkId = 0;
            this._check();
            return GLib.SOURCE_REMOVE;
        });
    }

    _covered(card) {
        const {x, y, width, height} = card;
        return global.workspace_manager.get_active_workspace().list_windows().some(w => {
            if (w.minimized || !w.showing_on_its_workspace())
                return false;
            const r = w.get_frame_rect();
            return r.x <= x && r.y <= y &&
                r.x + r.width >= x + width && r.y + r.height >= y + height;
        });
    }

    _check() {
        const s = this._settings;
        const home = this._detached ? this._playerCard : this._card;
        const live = this._spotify.playing && s.get_boolean('show-player') &&
            !Main.overview.visible &&
            home.visible && !this._covered(home);
        for (const [, card, piece] of this._pieces)
            piece.setLive?.(card.visible && !Main.overview.visible && !this._covered(card));
        const spin = live && s.get_boolean('spin') &&
            (s.get_boolean('spin-on-battery') || this._battery?.State !== DISCHARGING);

        if (live && !this._progressId) {
            this._progressId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 1, () => {
                this._setFill(this._songTrack, this._songFill, this._spotify.progress);
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!live && this._progressId) {
            GLib.source_remove(this._progressId);
            this._progressId = 0;
        }

        if (spin && !this._spinId) {
            let last = GLib.get_monotonic_time();
            this._spinId = GLib.timeout_add(GLib.PRIORITY_LOW, SPIN_INTERVAL_MS, () => {
                const now = GLib.get_monotonic_time();
                this._angle = (this._angle + (now - last) / 1e6 * 360 / SPIN_SECONDS_PER_TURN) % 360;
                last = now;
                this._label.rotation_angle_z = this._angle;
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!spin && this._spinId) {
            GLib.source_remove(this._spinId);
            this._spinId = 0;
        }
    }

    disable() {
        for (const id of [this._checkId, this._progressId, this._spinId, this._openId]) {
            if (id)
                GLib.source_remove(id);
        }
        this._checkId = this._progressId = this._spinId = this._openId = 0;
        this._cancel.cancel();
        if (this._batteryId)
            this._battery.disconnect(this._batteryId);
        this._batteryId = 0;
        for (const object of [this._clock, this._interface, this._settings, Main.layoutManager,
            Main.overview, global.display, global.window_manager])
            object.disconnectObject(this);
        this._spotify.destroy();
        this._drag?.grab.dismiss();
        this._menu.destroy();
        this._sounds.destroy();
        this._phone.destroy();
        this._floppies.destroy();
        this._topBar.destroy();
        this._records.destroy();
        this._notes.destroy();
        this._pager.destroy();
        for (const part of this._system)
            part.destroy();
        for (const [, , piece] of this._pieces)
            piece.destroy();
        for (const card of this._cards)
            card.destroy();
        this._sounds = this._system = this._pieces = this._cards = this._pager = null;
        this._phone = this._records = this._floppies = this._topBar = this._notes = this._timer = null;
        this._focus = false;
        this._card = this._playerCard = this._menu = this._menuManager = this._spotify = this._battery = null;
        this._clock = this._interface = this._settings = this._cancel = null;
        this._drag = this._choices = this._switches = null;
    }
}
