// Outline icons (Phosphor) in the top bar only. Every icon keeps following
// what it shows: when GNOME or an extension changes one, its outline version is
// looked up and put in its place. Icons without one are left alone.
import Gio from 'gi://Gio';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const LEVEL = n => n >= 90 ? 'full' : n >= 60 ? 'high' : n >= 30 ? 'medium' : n >= 10 ? 'low' : 'empty';

const NAMES = [
    [/^network-wireless-(signal-excellent|connected)$/, 'wifi-high'],
    [/^network-wireless-signal-good$/, 'wifi-medium'],
    [/^network-wireless-signal-ok$/, 'wifi-medium'],
    [/^network-wireless-signal-weak$/, 'wifi-low'],
    [/^network-wireless-(signal-none|acquiring)$/, 'wifi-none'],
    [/^network-wireless-(disabled|hardware-disabled|offline)$/, 'wifi-slash'],
    [/^network-wireless-no-route$/, 'wifi-x'],
    [/^network-wired$/, 'network'],
    [/^network-wired-(no-route|disconnected)$/, 'network-x'],
    [/^network-vpn$/, 'shield-check'],
    [/^audio-volume-(high|overamplified)$/, 'speaker-high'],
    [/^audio-volume-medium$/, 'speaker-low'],
    [/^audio-volume-low$/, 'speaker-none'],
    [/^audio-volume-muted$/, 'speaker-slash'],
    [/^battery-level-\d+-(charging|plugged-in|charged)$/, 'battery-charging'],
    [/^battery-level-(\d+)$/, m => `battery-${LEVEL(Number(m[1]))}`],
    [/^battery-(missing|caution|empty)$/, 'battery-warning'],
    [/^bluetooth-active$/, 'bluetooth-connected'],
    [/^bluetooth$/, 'bluetooth'],
    [/^bluetooth-(disabled|disconnected|hardware-disabled)$/, 'bluetooth-slash'],
    [/^airplane-mode$/, 'airplane'],
    [/^night-light$/, 'moon'],
    [/^microphone-(sensitivity-(high|medium|low)|sensitivity)$|^audio-input-microphone$/, 'microphone'],
    [/^microphone-(sensitivity-muted|disabled)$/, 'microphone-slash'],
    [/^power-profile-performance$/, 'lightning'],
    [/^power-profile-power-saver$/, 'leaf'],
    [/^system-shutdown$/, 'power'],
    [/^edit-paste$/, 'clipboard-text'],
    [/^face-smile$/, 'smiley'],
];
// Vitals ships its own pictures, one file for each kind of reading.
const VITALS = {
    memory: 'memory', cpu: 'cpu', processor: 'cpu', temperature: 'thermometer-simple', gpu: 'graphics-card',
    fan: 'fan', storage: 'hard-drive', network: 'network', 'network-download': 'arrow-down',
    'network-upload': 'arrow-up', 'network-rx': 'arrow-down', 'network-tx': 'arrow-up',
    voltage: 'lightning', system: 'monitor', battery: 'battery-high',
};

// The outline version of an icon, or null.
export function outline(gicon) {
    if (gicon instanceof Gio.ThemedIcon) {
        for (const name of gicon.get_names()) {
            const plain = name.replace(/-symbolic$/, '');
            for (const [pattern, to] of NAMES) {
                const match = plain.match(pattern);
                if (match)
                    return typeof to === 'function' ? to(match) : to;
            }
        }
    } else if (gicon instanceof Gio.FileIcon) {
        const path = gicon.get_file().get_path() ?? '';
        if (path.includes('/Vitals@CoreCoding.com/'))
            return VITALS[path.replace(/^.*\//, '').replace(/(-symbolic)?\.svg$/, '')] ?? null;
    }
    return null;
}

export class TopBarIcons {
    constructor(settings, folder) {
        this._settings = settings;
        this._folder = folder;
        this._made = new Map();
        this._seen = new Set(); // everything listened to
        this._icons = new Map(); // icon -> what it would show without this
        this._settings.connectObject('changed::outline-icons', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        const on = this._settings.get_boolean('outline-icons');
        if (on === !!this._on)
            return;
        this._on = on;
        if (on)
            this._watch(Main.panel);
        else
            this._stop();
    }

    _watch(actor) {
        if (this._seen.has(actor))
            return;
        this._seen.add(actor);
        actor.connectObject('child-added', (_a, child) => this._watch(child), 'destroy', () => {
            this._seen.delete(actor);
            this._icons.delete(actor);
        }, this);
        if (actor instanceof St.Icon) {
            actor.connectObject('notify::gicon', () => this._swap(actor),
                'notify::icon-name', () => this._swap(actor), this);
            this._swap(actor);
        }
        for (const child of actor.get_children())
            this._watch(child);
    }

    _swap(icon) {
        const now = icon.gicon;
        if (!now || [...this._made.values()].includes(now))
            return;
        const name = outline(now);
        if (!name) {
            this._icons.delete(icon);
            return;
        }
        if (!this._made.has(name)) {
            this._made.set(name, new Gio.FileIcon({
                file: Gio.File.new_for_path(`${this._folder}/${name}-symbolic.svg`),
            }));
        }
        this._icons.set(icon, now);
        icon.gicon = this._made.get(name);
    }

    _stop() {
        for (const actor of this._seen)
            actor.disconnectObject(this);
        this._seen.clear();
        for (const [icon, before] of this._icons)
            icon.gicon = before;
        this._icons.clear();
    }

    destroy() {
        this._settings.disconnectObject(this);
        if (this._on)
            this._stop();
        this._on = false;
        this._settings = null;
    }
}
