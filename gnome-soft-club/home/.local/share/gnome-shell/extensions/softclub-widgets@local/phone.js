// Flip phone: a shortcut brings up a Razr in the bottom right corner. Keys 1 to
// 9 open an app each, and typing anything else searches. It arrives closed, then flips open; the keys already work
// while it does. Nothing of it exists while it is closed.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Finder} from './finder.js';
import {isDark, use12h} from './look.js';
import {Overlay} from './overlay.js';
import * as Paint from './paint.js';

const SCALES = {small: 0.85, medium: 1, large: 1.2};
const KEY = 'phone-shortcut';
const SIDE = 60; // keeps clear of the notes tab on the edge
const BOTTOM = 14;
const SLIDE_MS = 200, FLIP_MS = 140, GLOW_MS = 120, PRESS_MS = 220;
const ROWS = 4; // search results that fit on the screen
const LETTERS = ['', 'abc', 'def', 'ghi', 'jkl', 'mno', 'pqrs', 'tuv', 'wxyz'];
const HELD = Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK |
    Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.META_MASK;
const MOVES = {
    [Clutter.KEY_Left]: -1, [Clutter.KEY_Right]: 1, [Clutter.KEY_Up]: -3, [Clutter.KEY_Down]: 3,
};

export class Phone {
    // sound(name) plays an interface sound if those are on; onOpen runs first.
    constructor(settings, {sound, onOpen}) {
        this._settings = settings;
        this._sound = sound;
        this._onOpen = onOpen;
        this._desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._settings.connectObject('changed::show-phone', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        const on = this._settings.get_boolean('show-phone');
        if (on && !this._bound) {
            this._action = Main.wm.addKeybinding(KEY, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, () => this.toggle());
        } else if (!on && this._bound) {
            Main.wm.removeKeybinding(KEY);
            this._overlay?.destroy();
        }
        this._bound = on;
    }

    toggle() {
        if (this._overlay)
            this._overlay.close();
        else
            this._open();
    }

    _apps() {
        const chosen = this._settings.get_strv('phone-apps');
        const dock = AppFavorites.getAppFavorites().getFavorites();
        const system = Shell.AppSystem.get_default();
        return Array.from({length: 9}, (_, i) =>
            (chosen[i] ? system.lookup_app(chosen[i]) : dock[i]) ?? null);
    }

    _open() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m)
            return;
        this._onOpen();
        this._list = this._apps();
        this._at = Math.max(0, this._list.findIndex(app => app));
        this._words = null; // what is being searched for; null shows the apps
        this._fresh = true;
        const wanted = SCALES[this._settings.get_string('phone-size')] ?? 1;
        const k = this._k = Math.min(wanted, (m.height - 60) / Paint.PHONE_H);
        const overlay = this._overlay = new Overlay({
            onKey: (keysym, action, state) => this._onKey(keysym, action, state),
            onEscape: () => this._leaveSearch(),
            onClose: () => this._slideAway(),
        });
        try {
            this._body = this._build(k);
            overlay.root.add_child(this._body);
            const [w, h] = Paint.phoneSize(k);
            const margin = Paint.PHONE_MARGIN * k;
            this._body.set_position(Math.round(m.x + m.width - SIDE - w + margin),
                Math.round(m.y + m.height - BOTTOM - h + margin));
            this._drop = h;
            this._arrive();
            this._finder = this._makeFinder();
            this._sound('menu-open');
        } catch (error) {
            this._dropFinder();
            overlay.destroy(); // never leave the screen blocked
            console.log(`Soft Club phone: ${error.message}`);
        }
    }

    // The lid is two flat pictures: its outside folds up to nothing at the
    // hinge, then its inside grows from there.
    _arrive() {
        const {whole, base, top, lid} = this._parts, body = this._body;
        const {EASE_OUT_CUBIC, EASE_IN_SINE, EASE_OUT_SINE, LINEAR} = Clutter.AnimationMode;
        whole.hide();
        top.set({visible: false, scale_y: 0, scale_x: 1.1});
        for (const actor of this._inside)
            actor.opacity = 0;
        const lightUp = () => {
            whole.show();
            for (const part of [base, top, lid])
                part.hide();
            for (const actor of this._inside ?? [])
                actor.ease({opacity: 255, duration: GLOW_MS, mode: LINEAR});
        };
        const unfold = () => {
            top.show();
            top.ease({scale_y: 1, scale_x: 1, duration: FLIP_MS, mode: EASE_OUT_SINE, onComplete: lightUp});
        };
        const lift = () => lid.ease({
            scale_y: 0, scale_x: 1.1, duration: FLIP_MS, mode: EASE_IN_SINE, onComplete: unfold,
        });
        body.translation_y = this._drop;
        body.ease({translation_y: 0, duration: SLIDE_MS, mode: EASE_OUT_CUBIC, onComplete: lift});
    }

    _build(k) {
        const dark = isDark(this._settings);
        const body = new St.Widget({style_class: `softclub-phone${dark ? ' dark' : ''}`, reactive: true});
        body.set_size(...Paint.phoneSize(k));
        const {screen, keys, cells, icon, list} = Paint.phoneParts(k);
        this._parts = {};
        for (const [name, [x, y, w, h], hinge] of Paint.phonePieces(k)) {
            const part = this._parts[name] = new St.Widget({style_class: `softclub-phone-${name}`});
            part.set_position(x, y);
            part.set_size(w, h);
            part.set_pivot_point(0.5, hinge);
            body.add_child(part);
        }
        const put = (actor, [x, y, w, h]) => {
            actor.set_position(x, y);
            actor.set_size(w, h);
            body.add_child(actor);
        };
        this._screen = new St.DrawingArea();
        this._screen.connect('repaint', area => {
            const cr = area.get_context();
            const now = GLib.DateTime.new_now_local();
            const twelve = use12h(this._settings, this._desktop);
            Paint.phoneScreen(cr, {
                time: now.format(twelve ? '%I:%M' : '%H:%M').replace(/^0/, twelve ? '' : '0'),
                day: now.format('%a %-d'), at: this._at, filled: this._list.map(app => !!app),
                apps: this._words === null, name: this._footer(),
            }, k);
            cr.$dispose();
        });
        put(this._screen, screen);
        this._inside = [this._screen];
        this._cells = [];
        this._keyBoxes = keys;
        this._list.forEach((app, i) => {
            if (!app)
                return;
            const picture = app.create_icon_texture(icon);
            picture.x_align = picture.y_align = Clutter.ActorAlign.CENTER;
            const cell = new St.Button({accessible_name: app.get_name(), child: picture});
            const key = new St.Button({
                accessible_name: `${i + 1}, ${app.get_name()}`, style_class: 'softclub-phone-key',
            });
            for (const button of [cell, key]) {
                button.connect('clicked', () => this._press(i));
                button.connect('notify::hover', () => button.hover && this._select(i));
            }
            put(cell, cells[i]);
            this._inside.push(cell);
            this._cells.push(cell);
            put(key, keys[i]);
        });
        this._glow = new St.Widget({style_class: 'softclub-phone-glow', opacity: 0});
        body.add_child(this._glow);
        this._page = new St.Widget({style_class: 'softclub-find', visible: false, clip_to_allocation: true});
        this._page.style = `font-size: ${Math.max(9, Math.round(12.5 * k))}px;`;
        put(this._page, list);
        this._pageSize = list.slice(2);
        this._inside.push(this._page);
        return body;
    }

    _select(i) {
        if (i === this._at || !this._list[i])
            return;
        this._at = i;
        this._fresh = false;
        this._screen.queue_repaint();
    }

    _onKey(keysym, action, state = 0) {
        if (action === this._action && action !== Meta.KeyBindingAction.NONE) {
            this._overlay.close();
            return true;
        }
        if (this._words !== null)
            return this._searchKey(keysym, state);
        const digit = keysym >= Clutter.KEY_1 && keysym <= Clutter.KEY_9 ? keysym - Clutter.KEY_1
            : keysym >= Clutter.KEY_KP_1 && keysym <= Clutter.KEY_KP_9 ? keysym - Clutter.KEY_KP_1 : -1;
        if (digit >= 0) {
            this._press(digit);
        } else if (keysym in MOVES) {
            // Skip empty keys, and stay put at the edges.
            for (let i = this._at + MOVES[keysym]; i >= 0 && i < 9; i += MOVES[keysym]) {
                if (this._list[i]) {
                    this._select(i);
                    break;
                }
            }
        } else if ([Clutter.KEY_Return, Clutter.KEY_KP_Enter].includes(keysym)) {
            this._press(this._at);
        } else {
            return this._searchKey(keysym, state);
        }
        return true;
    }

    _press(i) {
        const app = this._list[i];
        if (!app || !this._overlay)
            return;
        this._select(i);
        this._overlay.close();
        Main.overview.hide();
        app.activate();
    }

    // Without its sources the phone still opens apps, just as before.
    _makeFinder() {
        try {
            return new Finder(() => this._onResults());
        } catch (error) {
            console.log(`Soft Club phone search: ${error.message}`);
            return null;
        }
    }

    _dropFinder() {
        this._finder?.destroy();
        this._finder = null;
    }

    _footer() {
        if (this._words === null)
            return this._fresh && this._finder ? 'Type to search' : this._list[this._at]?.get_name() ?? 'No apps yet';
        const {results, busy, stale} = this._finder;
        if (results.length && !stale)
            return 'Open';
        return !this._words.trim() ? 'Search' : busy ? 'Searching' : 'Nothing found';
    }

    // Returns true when the key was part of a search.
    _searchKey(keysym, state) {
        if (!this._finder)
            return false;
        const words = this._words;
        if (words !== null) {
            const step = {[Clutter.KEY_Up]: -1, [Clutter.KEY_Down]: 1}[keysym];
            if (step) {
                this._pick(this._hit + step);
                return true;
            }
            if ([Clutter.KEY_Return, Clutter.KEY_KP_Enter].includes(keysym)) {
                this._openResult(this._hit);
                return true;
            }
            if (keysym === Clutter.KEY_BackSpace) {
                const all = state & Clutter.ModifierType.CONTROL_MASK;
                const left = all ? '' : [...words].slice(0, -1).join('');
                if (left)
                    this._search(left);
                else
                    this._leaveSearch();
                return true;
            }
        }
        const char = state & HELD ? '' : String.fromCodePoint(Clutter.keysym_to_unicode(keysym) || 0);
        if (!/^[^\p{C}]$/u.test(char))
            return false;
        // Space or / starts a search that may begin with a number.
        this._search(words === null ? char.replace(/[ /]/, '') : words + char);
        const key = LETTERS.findIndex(letters => letters.includes(char.toLowerCase()) && letters);
        if (key >= 0) {
            const [x, y, w, h] = this._keyBoxes[key];
            this._glow.remove_all_transitions();
            this._glow.set_position(x, y);
            this._glow.set_size(w, h);
            this._glow.opacity = 255;
            this._glow.ease({opacity: 0, duration: PRESS_MS, mode: Clutter.AnimationMode.EASE_IN_QUAD});
        }
        return true;
    }

    _search(words) {
        this._words = words;
        this._hit = 0;
        this._moved = this._eager = false;
        for (const cell of this._cells)
            cell.hide();
        this._page.show();
        this._finder.find(words);
    }

    // Back to the apps; false when they are already showing.
    _leaveSearch() {
        if (this._words === null)
            return false;
        this._words = null;
        this._eager = false;
        this._finder.find('');
        this._page.hide();
        for (const cell of this._cells)
            cell.show();
        this._screen.queue_repaint();
        return true;
    }

    _onResults() {
        if (this._words === null || !this._page)
            return;
        const {results, stale} = this._finder;
        if (!stale) {
            // Slower sources add to the list; stay on the result that was picked.
            const same = this._moved ? results.findIndex(r => r.key === this._hitKey) : 0;
            this._hit = Math.max(0, same);
            this._hitKey = results[this._hit]?.key;
            if (this._eager && results.length) {
                this._openResult(0);
                return;
            }
        }
        this._showResults();
    }

    _pick(i) {
        const {results, stale} = this._finder;
        if (stale || i === this._hit || i < 0 || i >= results.length)
            return;
        this._hit = i;
        this._hitKey = results[i].key;
        this._moved = true;
        this._showResults();
    }

    _showResults() {
        const k = this._k, page = this._page, {results} = this._finder;
        const pad = Math.round(5 * k), box = Math.round(23 * k), top = box + pad * 2;
        const [w, h] = this._pageSize;
        const width = w - pad * 2, height = Math.floor((h - top) / ROWS);
        page.destroy_all_children();
        const text = new St.Label({style_class: 'softclub-find-box', text: `${this._words}|`});
        text.clutter_text.ellipsize = Pango.EllipsizeMode.START;
        text.style = `padding-top: ${Math.round(3 * k)}px;`;
        text.set_position(pad, pad);
        text.set_size(width, box);
        page.add_child(text);
        if (!results.length) {
            const note = new St.Label({style_class: 'softclub-find-note'});
            note.text = this._words.trim() ? '' : 'Apps, settings, files';
            note.set_position(pad * 2, top + pad);
            page.add_child(note);
        }
        const first = Math.max(0, Math.min(this._hit - ROWS + 1, results.length - ROWS));
        results.slice(first, first + ROWS).forEach((result, n) => {
            const i = first + n, size = Math.round(24 * k);
            const row = new St.Widget();
            const icon = Finder.icon(result, size);
            if (icon) {
                icon.set_position(pad, Math.round((height - size) / 2) - 1);
                row.add_child(icon);
            }
            [['softclub-find-title', result.meta.name], ['', Finder.about(result)]].forEach(([style, words], line) => {
                const label = new St.Label({style_class: style, text: words ?? ''});
                label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                label.set_position(size + pad * 2, Math.round(height * (line ? 0.48 : 0.03)));
                label.width = width - size - pad * 3;
                row.add_child(label);
            });
            const button = new St.Button({
                style_class: `softclub-find-row${i === this._hit ? ' on' : ''}`, child: row,
                accessible_name: `${result.meta.name}, ${Finder.about(result)}`,
            });
            button.set_position(pad, top + n * height);
            button.set_size(width, height);
            button.connect('clicked', () => this._openResult(i));
            page.add_child(button);
        });
        this._screen.queue_repaint();
    }

    _openResult(i) {
        const {results, stale, busy} = this._finder;
        if (stale || !results[i]) {
            this._eager = busy; // Enter came first: open the top result when it arrives
            return;
        }
        const result = results[i];
        this._overlay.close();
        Main.overview.hide();
        Finder.open(result);
    }

    _slideAway() {
        const overlay = this._overlay, body = this._body;
        const {whole, base, top, lid} = this._parts ?? {};
        for (const actor of this._inside ?? [])
            actor.hide();
        this._dropFinder();
        this._overlay = this._body = this._screen = this._parts = this._inside = null;
        this._cells = this._page = this._glow = null;
        if (!overlay?.root || !body)
            return;
        this._sound('menu-close');
        this._leaving = overlay;
        // The same in reverse, a little faster, from wherever the lid is now.
        const {EASE_IN_QUAD, EASE_IN_SINE, EASE_OUT_SINE} = Clutter.AnimationMode;
        const folded = !whole.visible && !top.visible;
        for (const actor of [body, top, lid])
            actor.remove_all_transitions();
        whole.hide();
        base.show();
        lid.show();
        const drop = () => body.ease({
            translation_y: this._drop, duration: SLIDE_MS * 0.7, mode: EASE_IN_QUAD,
            onComplete: () => overlay.destroy(),
        });
        const shut = () => {
            top.hide();
            lid.ease({scale_y: 1, scale_x: 1, duration: FLIP_MS * 0.7, mode: EASE_OUT_SINE, onComplete: drop});
        };
        if (folded) {
            shut();
            return;
        }
        top.show();
        lid.set({scale_y: 0, scale_x: 1.1});
        top.ease({scale_y: 0, scale_x: 1.1, duration: FLIP_MS * 0.7, mode: EASE_IN_SINE, onComplete: shut});
    }

    destroy() {
        this._overlay?.close();
        this._leaving?.destroy();
        if (this._bound)
            Main.wm.removeKeybinding(KEY);
        this._settings.disconnectObject(this);
        this._leaving = this._settings = this._desktop = this._list = null;
    }
}
