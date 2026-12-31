// Pager notifications: GNOME decides when a message pops up and for how long;
// this only swaps the pop-up itself for a pager, and its sound for a beep.
// If anything goes wrong the normal pop-up is left in place. While the focus
// timer runs it also holds pop-ups back; they stay in GNOME's message list.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

import {isDark, use12h} from './look.js';
import * as Paint from './paint.js';

const SCALES = {small: 0.85, medium: 1, large: 1.2};
const REPEAT_MS = 10000; // a message that keeps updating beeps once
const LONGEST = 600;

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};

// Kept here so locking the screen, which restarts the extension, does not lose the count.
const kept = {held: 0};

export function plain(text, markup) {
    if (!text)
        return '';
    if (markup) {
        text = text.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
            .replace(/&#(\d+);/g, (whole, n) => n <= 0x10ffff ? String.fromCodePoint(n) : whole)
            .replace(/&(\w+);/g, (whole, name) => ENTITIES[name] ?? whole);
    }
    return text.trim();
}

export class Pager {
    // onHeld runs when another message is held back.
    constructor(extension, settings, onHeld) {
        this._onHeld = onHeld;
        this._dir = extension.dir.get_child('sounds');
        this._settings = settings;
        this._desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._settings.connectObject('changed::show-pager', () => this._sync(),
            'changed::pager-tone', () => this._try(), 'changed::pager-sound', () => this._try(), this);
        this._sync();
    }

    _sync() {
        this._injections?.clear();
        this._injections = null;
        const on = this._settings.get_boolean('show-pager');
        const pager = this;
        this._injections = new InjectionManager();
        this._injections.overrideMethod(MessageTray.MessageTray.prototype, '_showNotification', original =>
            function (...args) {
                if (pager._hold(this))
                    return;
                original.apply(this, args);
                if (on)
                    pager._swap(this);
            });
        if (!on)
            return;
        this._injections.overrideMethod(MessageTray.Notification.prototype, 'playSound', original =>
            function (...args) {
                if (!pager._beepFor(this))
                    original.apply(this, args);
            });
    }

    // Takes waiting pop-ups off GNOME's list. True when nothing is left to show;
    // urgent ones, such as a nearly empty battery, still come through.
    _hold(tray) {
        if (!this._holding)
            return false;
        const queue = tray._notificationQueue;
        const urgent = n => n.urgency === MessageTray.Urgency.CRITICAL || n.forFeedback;
        const waiting = queue.filter(n => !urgent(n));
        tray._notificationQueue = queue.filter(urgent);
        for (const notification of waiting) {
            if (!notification._softclubHeld)
                kept.held++;
            notification._softclubHeld = true;
        }
        if (waiting.length) {
            tray.emit('queue-changed');
            this._onHeld();
        }
        return !tray._notificationQueue.length;
    }

    get held() {
        return kept.held;
    }

    take() {
        const count = kept.held;
        kept.held = 0;
        return count;
    }

    // Starts or stops holding. When it stops, says once how much came in.
    hold(holding) {
        if (holding === !!this._holding)
            return;
        this._holding = holding;
        const count = holding ? 0 : this.take();
        if (!count)
            return;
        const source = MessageTray.getSystemSource();
        const note = new MessageTray.Notification({
            source, title: 'While you focused', isTransient: true,
            body: `${count} new message${count === 1 ? '' : 's'}. Press green to read`,
        });
        note.connect('activated', () => this.read());
        source.addNotification(note);
    }

    // GNOME's list of messages, under the clock in the top bar.
    read() {
        Main.panel.statusArea.dateMenu?.menu.open();
    }

    _swap(tray) {
        const old = tray._banner, notification = tray._notification;
        if (!old || !notification)
            return;
        let banner;
        try {
            banner = this._build(notification);
            tray._bannerBin.add_child(banner);
        } catch (error) {
            banner?.destroy();
            console.log(`Soft Club pager: ${error.message}`);
            return;
        }
        const open = old.expanded;
        tray._banner = banner;
        old.destroy();
        if (open)
            banner.expand(false);
    }

    _build(notification) {
        const text = key => this._settings.get_string(key);
        const dark = isDark(this._settings, 'pager-finish');
        const k = SCALES[text('pager-size')] ?? 1;
        const twelve = use12h(this._settings, this._desktop);

        const root = new St.BoxLayout({
            style_class: `softclub-pager${dark ? ' dark' : ''}`, reactive: true,
            orientation: Clutter.Orientation.VERTICAL, x_align: Clutter.ActorAlign.CENTER,
        });
        root.style = `font-size: ${Math.round(16 * k)}px;`;
        const face = new St.Widget({style_class: 'softclub-pager-face', x_align: Clutter.ActorAlign.CENTER});
        face.set_size(...Paint.pagerSize(k));
        root.add_child(face);

        const facts = () => ({
            title: plain(notification.title, false).replace(/\s+/g, ' '),
            body: plain(notification.body, notification.useBodyMarkup),
            time: (notification.datetime?.to_local() ?? GLib.DateTime.new_now_local())
                .format(twelve ? '%I:%M' : '%H:%M').replace(/^0(?=\d:)/, twelve ? '' : '0'),
        });
        let now = facts();
        const parts = Paint.pagerParts(k);
        const lcd = new St.DrawingArea();
        lcd.set_size(parts.lcd[2], parts.lcd[3]);
        lcd.connect('repaint', () => {
            const cr = lcd.get_context();
            Paint.pager(cr, now, k);
            cr.$dispose();
        });
        const button = (name, [x, y, w, h], act, params = {}) => {
            const item = new St.Button({accessible_name: name, ...params});
            item.set_position(x, y);
            item.set_size(w, h);
            item.connect('clicked', act);
            face.add_child(item);
        };
        // Set to null once the message is gone, so a late click does nothing.
        let live = notification;
        const open = () => live?.activate();
        button('Open', parts.lcd, open, {child: lcd});
        button('Dismiss', parts.red,
            () => live?.destroy(MessageTray.NotificationDestroyedReason.DISMISSED), {style_class: 'softclub-pager-key'});
        button('Open', parts.green, open, {style_class: 'softclub-pager-key'});

        // The whole text and the app's own buttons, shown when you point at the pager.
        const more = new St.BoxLayout({
            style_class: 'softclub-pager-more', visible: false,
            orientation: Clutter.Orientation.VERTICAL, x_align: Clutter.ActorAlign.CENTER,
        });
        more.set_width(parts.more);
        const full = new St.Label({style_class: 'softclub-pager-text'});
        full.clutter_text.line_wrap = true;
        const row = new St.BoxLayout({style_class: 'softclub-pager-actions'});
        more.add_child(full);
        more.add_child(row);
        root.add_child(more);

        const refresh = () => {
            now = facts();
            root.accessible_name = `${now.title}. ${now.body}`;
            lcd.queue_repaint();
            const all = `${now.title}\n${now.body}`.trim();
            full.text = all.length > LONGEST ? `${all.slice(0, LONGEST)}…` : all;
            full.visible = !Paint.pagerFits(now, k);
            row.visible = row.get_n_children() > 0;
            more.visible = root.expanded && (full.visible || row.visible);
        };
        const actions = () => {
            row.destroy_all_children();
            for (const action of notification.actions.slice(0, 3)) {
                const item = new St.Button({
                    style_class: 'softclub-button softclub-pager-action', label: action.label,
                    can_focus: true, x_expand: true,
                });
                item.connect('clicked', () => live && action.activate());
                row.add_child(item);
            }
            refresh();
        };
        root.expanded = false;
        root.expand = () => {
            root.expanded = true;
            refresh();
        };
        actions();
        notification.connectObject(
            'notify::title', refresh, 'notify::body', refresh, 'notify::datetime', refresh,
            'action-added', actions, 'action-removed', actions,
            'destroy', () => (live = null), root);
        return root;
    }

    // True when the pager handled the sound.
    _beepFor(notification) {
        if (!this._settings.get_boolean('pager-sound'))
            return false;
        const now = GLib.get_monotonic_time() / 1000;
        const recent = now - (notification._softclubBeep ?? -REPEAT_MS) < REPEAT_MS;
        if (!notification._softclubQuiet && !recent && notification.source?.policy.enableSound) {
            notification._softclubBeep = now;
            this._play();
        }
        return true;
    }

    // Lets you hear a sound as you pick it in the settings.
    _try() {
        if (this._settings.get_boolean('show-pager') && this._settings.get_boolean('pager-sound'))
            this._play();
    }

    _play() {
        global.display.get_sound_player().play_from_file(
            this._dir.get_child(`pager-${this._settings.get_string('pager-tone')}.ogg`), 'Pager', null);
    }

    destroy() {
        this._injections?.clear();
        this._settings.disconnectObject(this);
        this._injections = this._settings = this._desktop = null;
    }
}
