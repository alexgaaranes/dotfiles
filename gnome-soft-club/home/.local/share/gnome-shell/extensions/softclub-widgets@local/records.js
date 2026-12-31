// Vinyl selector: a click on the player's record brings up your own records in
// the middle of a dimmed screen, as a row of vinyls, a fan or a crate. Drag one
// sideways to move it. Nothing of it exists while it is closed.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {isDark} from './look.js';
import {NameTag} from './nametag.js';
import {Overlay} from './overlay.js';
import * as Paint from './paint.js';

const WIDTH = 1300, HEIGHT = 640;
const MOVE_MS = 240, FADE_MS = 160, TURN_MS = 5000;
// Size of a record, where the line starts, and the most room between two.
const LAYOUTS = {row: [320, 70, 150, 900], fan: [300, 150, 150, 900], crate: [300, 70, 120, 760]};
const PLAIN = [['#7fc4cf', '#1f6273'], ['#ff9d70', '#8f3a1c'], ['#b6d1bf', '#3f7f73'], ['#c3cfe0', '#4a5f86']];

// Kept here so the record picked last is in front next time.
const kept = {uri: ''};

export function readRecords(settings) {
    return settings.get_value('records').deepUnpack().map(([uri, name, cover]) => {
        const kind = uri.startsWith('spotify:album:') ? 'Album' : 'Playlist';
        return {uri, kind, name: name || kind, cover};
    });
}

// Where a record goes: i is its place, hot the highlighted one. In pixels at full size.
export function place(layout, i, hot, count) {
    const [, , most, room] = LAYOUTS[layout];
    const step = Math.min(most, room / Math.max(1, count - 1));
    const o = i - (count - 1) / 2, d = i - hot, on = d === 0, side = Math.sign(d);
    if (layout === 'row')
        return {x: o * step + side * 62, y: on ? -6 : 14, turn: 0, yaw: 0, scale: on ? 1.16 : 0.94, out: [0, 0]};
    if (layout === 'fan') {
        const slot = Math.min(9, 54 / Math.max(1, count - 1));
        const a = o * slot * (on ? 0.35 : 1), up = on ? 46 : 0;
        // The arc keeps its shape however many there are.
        return {
            x: o * step * 0.86 + side * 26 + Math.sin(a * Math.PI / 180) * up,
            y: (o * slot / 9) ** 2 * 9 - Math.cos(a * Math.PI / 180) * up,
            turn: a, yaw: 0, scale: on ? 1.1 : 0.96, out: on ? [0, -120] : [0, 0],
        };
    }
    return {
        x: o * step + (d > 0 ? 165 : d < 0 ? -85 : -20), y: 0, turn: 0, yaw: -side * 56,
        scale: on ? 1.08 : 0.94, out: on ? [130, 0] : [0, 0],
    };
}

export class Records {
    // play(uri) starts a record; settings() opens the page where links are added.
    constructor(settings, {play, openSettings}) {
        this._settings = settings;
        this._play = play;
        this._openSettings = openSettings;
    }

    open() {
        const m = Main.layoutManager.primaryMonitor;
        if (this._overlay || !m)
            return;
        const layout = this._layout = this._settings.get_string('record-layout');
        this._list = readRecords(this._settings);
        const k = this._k = Math.min(1, m.width / (WIDTH + 40), m.height / (HEIGHT + 80));
        this._dark = isDark(this._settings);
        const overlay = this._overlay = new Overlay({
            dim: true, onKey: (keysym, _action, state) => this._onKey(keysym, state), onClose: () => this._fade(),
        });
        try {
            const box = new St.Widget({style_class: `softclub-records${this._dark ? ' dark' : ''}`});
            box.style = `font-size: ${Math.round(16 * k)}px;`;
            box.set_size(Math.round(WIDTH * k), Math.round(HEIGHT * k));
            box.set_position(Math.round(m.x + (m.width - WIDTH * k) / 2), Math.round(m.y + (m.height - HEIGHT * k) / 2));
            overlay.root.add_child(box);
            this._holder = new St.Widget();
            this._holder.set_size(box.width, box.height);
            box.add_child(this._holder);
            this._items = this._list.map((record, i) => this._item(record, i, layout));
            box.add_child(this._buildPlate());
            if (this._list.length) {
                this._buildStrips(box, layout);
                this._buildDrag(box);
            }
            this._hot = -1;
            const last = this._list.findIndex(record => record.uri === kept.uri);
            this._highlight(last >= 0 ? last : this._list.length >> 1);
            overlay.root.opacity = 0;
            overlay.root.ease({opacity: 255, duration: FADE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        } catch (error) {
            overlay.destroy(); // never leave the screen blocked
            console.log(`Soft Club records: ${error.message}`);
        }
    }

    _item(record, i, layout) {
        const k = this._k, [full, top] = LAYOUTS[layout];
        const size = Math.round(full * k), sleeve = layout !== 'row';
        const centre = (actor, wide, parent) => {
            actor.set_size(wide, wide);
            actor.set_position(Math.round((size - wide) / 2), Math.round((size - wide) / 2));
            actor.set_pivot_point(0.5, 0.5);
            parent.add_child(actor);
            return actor;
        };
        const item = new St.Widget();
        item.set_size(size, size);
        item.set_position(Math.round((WIDTH * k - size) / 2), Math.round(top * k));
        item.set_pivot_point(0.5, 0.5);

        const across = sleeve ? size - Math.round(16 * k) : size;
        const vinyl = item._vinyl = new St.Widget();
        vinyl.set_size(size, size);
        centre(new St.Widget({style_class: 'softclub-disc'}), across, vinyl);
        const label = Math.round(across / 2);
        item._label = centre(new St.Widget({style: this._picture(record, i, label / 2)}), label, vinyl);
        centre(new St.Widget({style_class: 'softclub-spindle'}), Math.round(9 * k), vinyl);
        item.add_child(vinyl);

        if (sleeve) {
            const cover = new St.Widget({style: `${this._picture(record, i, 4)} border: 1px solid rgba(255, 255, 255, 0.35);`});
            centre(cover, size, item);
            if (!record.cover) {
                const name = new St.Label({style_class: 'softclub-case-title', text: record.name});
                name.clutter_text.line_wrap = true;
                name.set_position(Math.round(18 * k), Math.round(18 * k));
                name.width = size - Math.round(36 * k);
                cover.add_child(name);
            }
            const light = new St.DrawingArea();
            light.connect('repaint', () => {
                const cr = light.get_context();
                Paint.shine(cr, size, size);
                cr.$dispose();
            });
            centre(light, size, item);
        }
        // Darkens every record but the one in front.
        const shade = item._shade = new St.Widget({
            style: `background-color: rgba(10, 35, 45, 0.42); border-radius: ${sleeve ? 4 : Math.ceil(size / 2)}px;`,
        });
        centre(shade, size, item);
        this._holder.add_child(item);
        return item;
    }

    _picture(record, i, radius) {
        const [top, bottom] = PLAIN[i % PLAIN.length];
        const image = record.cover && GLib.file_test(record.cover, GLib.FileTest.EXISTS)
            ? `background-image: url("${record.cover}"); background-size: cover;`
            : `background-gradient-direction: vertical; background-gradient-start: ${top}; background-gradient-end: ${bottom};`;
        return `border-radius: ${Math.ceil(radius)}px; ${image}`;
    }

    _buildPlate() {
        const k = this._k;
        this._name = new NameTag(k);
        let shown = this._name;
        if (!this._list.length) {
            this._name.setText('No records yet', 'Click here to add Spotify links');
            shown = new St.Button({child: this._name, accessible_name: 'Add records'});
            shown.connect('clicked', () => {
                this._overlay?.close();
                this._openSettings();
            });
        }
        shown.x_align = Clutter.ActorAlign.CENTER;
        const plate = new St.Bin({child: shown});
        plate.set_position(0, Math.round((this._list.length ? HEIGHT - 116 : HEIGHT / 2 - 45) * k));
        plate.set_size(Math.round(WIDTH * k), Math.round(90 * k));
        return plate;
    }

    // Still, unseen strips do the pointing, so a raised record never gets in
    // the way of the ones beside it.
    _buildStrips(box, layout) {
        const k = this._k, count = this._list.length, [size, top, most, room] = LAYOUTS[layout];
        const step = Math.min(most, room / Math.max(1, count - 1)), wing = size / 2;
        this._strips = this._list.map((_record, i) => {
            const strip = new St.Button();
            let left = WIDTH / 2 + (i - count / 2) * step, right = left + step;
            if (i === 0)
                left -= wing;
            if (i === count - 1)
                right += wing;
            strip.set_position(Math.round(left * k), Math.round((top - 40) * k));
            strip.set_size(Math.round(right * k) - Math.round(left * k), Math.round((size + 90) * k));
            strip.connect('notify::hover', () => strip.hover && !this._held && this._highlight(i));
            strip.connect('clicked', () => !this._held && this._choose(i));
            box.add_child(strip);
            return strip;
        });
    }

    // A sideways drag anywhere on the row moves the record it started on. The
    // gesture sits on the sheet, because the row itself lets clicks through.
    _buildDrag(box) {
        const k = this._k, count = this._list.length, [, , most, room] = LAYOUTS[this._layout];
        const step = Math.min(most, room / Math.max(1, count - 1));
        const pan = new Clutter.PanGesture({pan_axis: Clutter.PanAxis.X});
        const across = point => (point.x - box.x) / k - WIDTH / 2;
        const slot = x => Math.max(0, Math.min(count - 1, Math.round(x / step + (count - 1) / 2)));
        const follow = () => {
            if (!this._held)
                return;
            const x = Math.max(-WIDTH / 2, Math.min(WIDTH / 2, across(pan.get_centroid_abs())));
            this._held.x = x;
            this._move(slot(x));
            this._held.item.remove_transition('translation-x');
            this._held.item.translation_x = x * k;
        };
        pan.connect('recognize', () => {
            const from = pan.get_begin_centroid_abs(), x = across(from), y = (from.y - box.y) / k;
            const [size, top] = LAYOUTS[this._layout];
            if (count < 2 || !this._overlay || y < top - 40 || y > top + size + 50 ||
                Math.abs(x) > (count - 1) / 2 * step + size / 2)
                return;
            this._highlight(slot(x));
            this._held = {item: this._items[this._hot], x};
            this._arrange();
            follow();
        });
        pan.connect('pan-update', follow);
        for (const signal of ['end', 'cancel'])
            pan.connect(signal, () => this._letGo());
        this._overlay.root.add_action(pan);
    }

    _letGo() {
        if (!this._held)
            return;
        this._held = null;
        if (!this._overlay)
            return;
        this._arrange();
        this._save();
    }

    // Moves the highlighted record to another place; the others make room.
    _move(to) {
        if (to === this._hot)
            return;
        for (const row of [this._list, this._items])
            row.splice(to, 0, row.splice(this._hot, 1)[0]);
        this._hot = to;
        this._arrange();
    }

    _save() {
        const order = new Map(this._list.map((record, i) => [record.uri, i]));
        const old = this._settings.get_value('records').deepUnpack();
        const now = [...old].sort((a, b) => (order.get(a[0]) ?? old.length) - (order.get(b[0]) ?? old.length));
        if (now.some((record, i) => record !== old[i]))
            this._settings.set_value('records', new GLib.Variant('a(sss)', now));
    }

    _highlight(hot) {
        const count = this._list?.length;
        if (!count || hot === this._hot)
            return;
        this._hot = hot;
        this._arrange();
        this._items.forEach((item, i) => {
            item._label.remove_all_transitions();
            item._label.rotation_angle_z = 0;
            if (i === hot && St.Settings.get().enable_animations) {
                item._label.ease({
                    rotation_angle_z: 360, duration: TURN_MS, mode: Clutter.AnimationMode.LINEAR, repeatCount: -1,
                });
            }
        });
    }

    // Sends every record to its place. One being dragged stays on the pointer.
    _arrange() {
        const count = this._list.length, hot = this._hot;
        const {EASE_OUT_CUBIC} = Clutter.AnimationMode, k = this._k;
        this._items.forEach((item, i) => {
            const on = i === hot, at = place(this._layout, i, hot, count);
            if (item === this._held?.item)
                Object.assign(at, {x: this._held.x, y: at.y - 14, turn: 0, scale: at.scale * 1.04, out: [0, 0]});
            const move = {duration: MOVE_MS, mode: EASE_OUT_CUBIC};
            item.ease({
                translation_x: at.x * k, translation_y: at.y * k, rotation_angle_z: at.turn,
                rotation_angle_y: at.yaw, scale_x: at.scale, scale_y: at.scale, ...move,
            });
            item._vinyl.ease({translation_x: at.out[0] * k, translation_y: at.out[1] * k, ...move});
            item._shade.ease({opacity: on ? 0 : 255, ...move});
        });
        // A fan lies from left to right; the others are nearest at the front.
        const depth = i => i === hot ? count : this._layout === 'fan' ? i : -Math.abs(i - hot);
        this._items.map((item, i) => [depth(i), item]).sort((a, b) => a[0] - b[0])
            .forEach(([, item]) => this._holder.set_child_above_sibling(item, null));
        const record = this._list[hot];
        this._name.setText(record.name, `${record.kind}, ${hot + 1} of ${count}`);
        this._strips?.forEach((strip, i) => (strip.accessible_name = `Play ${this._list[i].name}, ${this._list[i].kind}`));
    }

    _onKey(keysym, state = 0) {
        const count = this._list.length;
        if (!count)
            return false;
        const step = {[Clutter.KEY_Left]: -1, [Clutter.KEY_Right]: 1}[keysym];
        if (step && state & Clutter.ModifierType.SHIFT_MASK) {
            this._move(Math.max(0, Math.min(count - 1, this._hot + step)));
            this._save();
        } else if (step) {
            this._highlight((this._hot + step + count) % count);
        } else if ([Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_space].includes(keysym)) {
            this._choose(this._hot);
        } else {
            return false;
        }
        return true;
    }

    _choose(i) {
        const record = this._list?.[i];
        if (!record || !this._overlay)
            return;
        kept.uri = record.uri;
        this._overlay.close();
        this._play(record.uri);
    }

    _fade() {
        const overlay = this._overlay;
        this._overlay = this._items = this._list = this._holder = this._name = this._strips = this._held = null;
        if (!overlay?.root)
            return;
        this._leaving = overlay;
        overlay.root.ease({
            opacity: 0, duration: FADE_MS, mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => overlay.destroy(),
        });
    }

    destroy() {
        this._overlay?.close();
        this._leaving?.destroy();
        this._leaving = this._settings = null;
    }
}
