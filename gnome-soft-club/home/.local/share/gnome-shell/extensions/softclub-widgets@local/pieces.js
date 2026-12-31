// The drawn desktop pieces: departure board, system monitor and caption.
// Each sits in a card made by the extension, which handles moving, the
// right-click menu and knowing when a card is out of sight.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {isDark, use12h} from './look.js';
import * as Paint from './paint.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const BOARDING_MS = 30 * 60 * 1000;
const FLIP_FRAME_MS = 60;

function canvas(card, draw) {
    const area = new St.DrawingArea();
    area.connect('repaint', () => {
        const cr = area.get_context();
        draw(cr);
        cr.$dispose();
    });
    card.add_child(area);
    return area;
}

// Next calendar events, shown like flights. Reads the list the clock menu
// already keeps, so it asks the calendar service for nothing extra.
export class Board {
    constructor(card, settings, desktop, isSeen) {
        this._settings = settings;
        this._desktop = desktop;
        this._isSeen = isSeen;
        this._events = [];
        this._rows = [];
        this._before = null;
        this._elapsed = null;
        this._area = canvas(card, cr => Paint.board(cr, this._rows, this._before,
            this._elapsed, this._scale, isDark(this._settings)));
    }

    sync(scale) {
        this.on = this._settings.get_boolean('show-board');
        this._scale = scale;
        this._area.set_size(...Paint.boardSize(this._settings.get_int('board-rows'), scale));
        this._area.queue_repaint();
        if (this.on)
            this.tick();
        else
            this._stop();
    }

    // Once a minute, and shortly after the calendar changes.
    tick() {
        if (!this.on)
            return;
        const menu = Main.panel.statusArea.dateMenu;
        const source = menu?._eventSource;
        if (source !== this._source) {
            this._source?.disconnectObject(this);
            this._source = source;
            const later = () => this._queue();
            source?.connectObject('changed', later, 'notify::has-calendars', later, this);
        }
        const now = new Date();
        // GNOME loads one calendar page at a time, and only turns the page
        // when its menu opens. Turn it here if the month is over.
        const page = menu?._calendar?._calendarBegin;
        if (page && !menu.menu.isOpen && page.getMonth() !== now.getMonth())
            menu._calendar.setDate(now);

        // Someone is looking at another month: keep the events we know.
        const covered = source?._curRequestBegin <= now && source?._curRequestEnd > now;
        if (covered)
            this._events = source.getEvents(now, new Date(now.getTime() + 60 * DAY_MS));
        this._show(this._events.filter(e => e.end > now || e.date >= now)
            .map(e => this._row(e, now)), !!source?.hasCalendars);
    }

    _row(event, now) {
        const start = GLib.DateTime.new_from_unix_local(event.date.getTime() / 1000);
        const today = GLib.DateTime.new_now_local();
        const allDay = event.end - event.date >= DAY_MS && start.get_hour() === 0 && start.get_minute() === 0;
        const running = event.date <= now;
        const sameDay = running || start.format('%F') === today.format('%F');
        const time = use12h(this._settings, this._desktop)
            ? start.format('%I:%M').replace(/^0/, '') + start.format('%p').charAt(0) : start.format('%H:%M');
        const soon = !allDay && !running && event.date - now <= BOARDING_MS;
        const status = allDay ? 'All day' : running ? 'Now' : soon ? 'Boarding' : 'On time';
        const name = (event.summary ?? '').replace(/\s+/g, ' ').trim() || 'Busy';
        return [allDay ? '' : time, name, sameDay ? 'Today' : start.format('%a %-d'),
            status, soon || (running && !allDay) ? 'soon' : 'ok'];
    }

    _show(rows, hasCalendars) {
        const count = this._settings.get_int('board-rows');
        if (!rows.length)
            rows = [['', hasCalendars ? 'No departures' : 'Add a calendar', '', '', 'ok']];
        rows = Array.from({length: count}, (_, i) => rows[i] ?? ['', '', '', '', 'ok']);
        if (JSON.stringify(rows) === JSON.stringify(this._rows))
            return;
        const before = this._rows;
        this._rows = rows;
        this._stopFlip();
        if (this._settings.get_boolean('board-flip') && this._isSeen() &&
            St.Settings.get().enable_animations)
            this._flip(before);
        this._area.queue_repaint();
    }

    _flip(before) {
        this._before = before;
        this._elapsed = 0;
        const start = GLib.get_monotonic_time();
        this._flipId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FLIP_FRAME_MS, () => {
            this._elapsed = (GLib.get_monotonic_time() - start) / 1000;
            this._area.queue_repaint();
            if (this._elapsed < Paint.FLIP_MS)
                return GLib.SOURCE_CONTINUE;
            this._flipId = 0;
            this._elapsed = this._before = null;
            return GLib.SOURCE_REMOVE;
        });
    }

    // Reloading empties the list first, so wait for it to settle.
    _queue() {
        if (this._queueId)
            GLib.source_remove(this._queueId);
        this._queueId = GLib.timeout_add(GLib.PRIORITY_LOW, 1500, () => {
            this._queueId = 0;
            this.tick();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopFlip() {
        if (this._flipId)
            GLib.source_remove(this._flipId);
        this._flipId = 0;
        this._elapsed = this._before = null;
    }

    _stop() {
        this._stopFlip();
        if (this._queueId)
            GLib.source_remove(this._queueId);
        this._queueId = 0;
        this._source?.disconnectObject(this);
        this._source = null;
    }

    destroy() {
        this._stop();
    }
}

function read(path) {
    try {
        const [, bytes] = GLib.file_get_contents(path);
        return new TextDecoder().decode(bytes);
    } catch {
        return '';
    }
}

// The processor's own sensor, not an average of everything in the laptop.
function findSensor() {
    const names = ['coretemp', 'k10temp', 'zenpower', 'acpitz'];
    const found = [];
    try {
        const base = '/sys/class/hwmon';
        const list = Gio.File.new_for_path(base).enumerate_children(
            'standard::name', Gio.FileQueryInfoFlags.NONE, null);
        for (const info of list) {
            const dir = `${base}/${info.get_name()}`;
            const rank = names.indexOf(read(`${dir}/name`).trim());
            if (rank >= 0 && read(`${dir}/temp1_input`))
                found.push([rank, `${dir}/temp1_input`]);
        }
    } catch {
        // No sensors: the line is left out.
    }
    return found.sort((a, b) => a[0] - b[0])[0]?.[1];
}

// Processor, memory and temperature on a small player.
export class Monitor {
    constructor(card, settings) {
        this._settings = settings;
        this._lines = [];
        this._area = canvas(card, cr => Paint.monitor(cr, this._lines, this._scale,
            isDark(this._settings, 'monitor-finish')));
    }

    sync(scale) {
        this.on = this._settings.get_boolean('show-monitor');
        this._scale = scale;
        this._sensor ??= findSensor() ?? null;
        this._parts = ['cpu', 'memory', 'temperature'].filter(part =>
            this._settings.get_boolean(`monitor-${part}`) && (part !== 'temperature' || this._sensor));
        this._area.set_size(...Paint.monitorSize(Math.max(1, this._parts.length), scale));
        if (this._id)
            this.setLive(false);
        this._lines = this._parts.map(part =>
            [{cpu: 'CPU', memory: 'MEM', temperature: 'TMP'}[part], 0, '--']);
        this._area.queue_repaint();
    }

    // Reads nothing while the card is covered or switched off.
    setLive(live) {
        if (live && !this._id) {
            this._update();
            this._id = GLib.timeout_add_seconds(GLib.PRIORITY_LOW,
                this._settings.get_int('monitor-seconds'), () => {
                    this._update();
                    return GLib.SOURCE_CONTINUE;
                });
        } else if (!live && this._id) {
            GLib.source_remove(this._id);
            this._id = 0;
        }
    }

    _update() {
        const lines = this._parts.map(part => this[`_${part}`]());
        if (JSON.stringify(lines) === JSON.stringify(this._lines))
            return;
        this._lines = lines;
        this._area.queue_repaint();
    }

    _cpu() {
        const ticks = read('/proc/stat').split('\n', 1)[0].trim().split(/\s+/).slice(1, 9).map(Number);
        const total = ticks.reduce((a, b) => a + b, 0);
        const idle = ticks[3] + ticks[4];
        const last = this._last ?? [0, 0];
        const used = total > last[0] ? 1 - (idle - last[1]) / (total - last[0]) : 0;
        this._last = [total, idle];
        return ['CPU', used, `${Math.round(Math.max(0, used) * 100)}%`];
    }

    _memory() {
        const text = read('/proc/meminfo');
        const value = name => Number(text.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))?.[1] ?? 0);
        const used = 1 - value('MemAvailable') / (value('MemTotal') || 1);
        return ['MEM', used, `${Math.round(used * 100)}%`];
    }

    _temperature() {
        const degrees = Math.round(Number(read(this._sensor)) / 1000);
        return ['TMP', degrees / 100, `${degrees}°C`];
    }

    destroy() {
        this.setLive(false);
    }
}

// Small print in the corner, with thin crosshairs around the screen.
export class Caption {
    constructor(card, settings, background) {
        this._settings = settings;
        this._area = canvas(card, cr => Paint.caption(cr, this._texts, this._area.width, this._scale));
        this._crosses = Array.from({length: 4}, () => {
            const holder = new St.Widget();
            const cross = canvas(holder, cr => Paint.crosshair(cr));
            cross.set_size(Paint.CROSS, Paint.CROSS);
            holder.set_size(Paint.CROSS, Paint.CROSS);
            background.add_child(holder);
            return holder;
        });
    }

    sync(scale) {
        this.on = this._settings.get_boolean('show-caption');
        this._scale = scale;
        this._texts = null;
        this.tick();
        this._placeCrosses();
    }

    // The crosshairs have no card of their own, so they are hidden here.
    hush(quiet) {
        this._quiet = quiet;
        this._placeCrosses();
    }

    _placeCrosses() {
        const m = Main.layoutManager.primaryMonitor;
        const crosses = this.on && !this._quiet && this._settings.get_boolean('caption-crosses') && !!m;
        this._crosses.forEach((cross, i) => {
            cross.visible = crosses;
            if (!crosses)
                return;
            const [x, y] = [[0.5, 0.2], [0.98, 0.54], [0.98, 0.95], [0.02, 0.8]][i];
            cross.set_position(Math.round(m.x + m.width * x - Paint.CROSS / 2),
                Math.round(m.y + m.height * y - Paint.CROSS / 2));
            cross.get_parent().set_child_above_sibling(cross, null);
        });
    }

    tick() {
        const date = GLib.DateTime.new_now_local().format('%d.%m.%Y');
        if (this._texts?.[1] === date)
            return;
        const text = key => this._settings.get_string(key);
        this._texts = [text('caption-title'), date, text('caption-line-1'), text('caption-line-2')];
        this._area.set_size(...Paint.captionSize(this._texts, this._scale));
        this._area.queue_repaint();
    }

    destroy() {
        for (const cross of this._crosses)
            cross.destroy();
    }
}
