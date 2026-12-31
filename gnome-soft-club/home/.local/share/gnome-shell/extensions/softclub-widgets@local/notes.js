// Sticky notes: real paper, photographed, behind a small tab on the right edge.
// They live in a plain text file of "# Title" and "- [ ] line" rows, which can
// also be edited by hand; only the row you touch here is changed.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {isDark} from './look.js';
import {Overlay} from './overlay.js';
import * as Paint from './paint.js';

const SCALES = {small: 0.85, medium: 1, large: 1.2};
const FOLDER = GLib.build_filenamev([GLib.get_user_data_dir(), 'softclub']);
export const FILE = GLib.build_filenamev([FOLDER, 'notes.md']);
const START = '# Today\n\n# Later\n';
const MAX_NOTES = 4, MAX_ROWS = 7;
const TOP = 290, WIDTH = 264, GAP = 12;
const PAPER = [1, 2, 3, 1], TILT = [-1.2, 1.3, -0.9, 1.1]; // which photo, and how askew in degrees

// Kept here so locking the screen, which restarts the extension, does not close them.
const kept = {open: false};

// Groups the lines under their titles. Every entry remembers its line number.
export function parse(text) {
    const notes = [];
    text.split('\n').forEach((raw, line) => {
        const head = raw.match(/^#+\s+(.*?)\s*$/);
        if (head) {
            notes.push({title: head[1], line, last: line, rows: []});
            return;
        }
        if (!raw.trim())
            return;
        if (!notes.length)
            notes.push({title: 'Notes', line: -1, last: -1, rows: []});
        const [, mark, words] = raw.match(/^\s*(?:[-*]\s+)?(?:\[([ xX])\]\s*)?(.*)$/);
        const note = notes.at(-1);
        note.last = line;
        note.rows.push({line, raw, text: words, done: /x/i.test(mark ?? '')});
    });
    return notes;
}

export function ticked(raw, done) {
    const [, indent, words] = raw.match(/^(\s*)(?:[-*]\s+)?(?:\[[ xX]\]\s*)?(.*)$/);
    return `${indent}- [${done ? 'x' : ' '}] ${words}`;
}

export class Notes {
    constructor(settings) {
        this._settings = settings;
        this._hush = false;
        const layer = Main.layoutManager._backgroundGroup;
        this._pile = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, visible: false});
        this._tab = new St.Button({accessible_name: 'Notes', can_focus: true});
        this._tab.connect('clicked', () => this._open(!kept.open));
        this._tabArea = new St.DrawingArea();
        this._tabArea.connect('repaint', area => {
            const cr = area.get_context();
            Paint.notesTab(cr, this._k, this._dark, this._tab.hover);
            cr.$dispose();
        });
        this._tab.connect('notify::hover', () => this._tabArea.queue_repaint());
        this._tab.set_child(this._tabArea);
        layer.add_child(this._pile);
        layer.add_child(this._tab);
    }

    sync() {
        this.on = this._settings.get_boolean('show-notes');
        this._k = SCALES[this._settings.get_string('notes-size')] ?? 1;
        this._dark = isDark(this._settings);
        this._tabArea.set_size(...Paint.notesTabSize(this._k));
        this._tabArea.queue_repaint();
        this._show();
    }

    // Tucked out of sight while the focus timer runs.
    hush(quiet) {
        if (quiet === this._hush)
            return;
        this._hush = quiet;
        this._show();
    }

    shut() {
        this._open(false);
    }

    _open(open) {
        if (kept.open === open)
            return;
        kept.open = open;
        this._show();
    }

    _show() {
        const tab = this.on && !this._hush, pile = tab && kept.open;
        this._tab.visible = tab;
        this.place();
        this._editor?.destroy();
        if (pile) {
            this._watch();
            this._draw();
        }
        if (pile === this._shown)
            return;
        this._shown = pile;
        this._pile.remove_all_transitions();
        if (pile) {
            this._pile.set({visible: true, opacity: 0, translation_x: 40});
            this._pile.ease({opacity: 255, translation_x: 0, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        } else {
            this._unwatch();
            this._pile.ease({
                opacity: 0, translation_x: 40, duration: 150, mode: Clutter.AnimationMode.EASE_IN_QUAD,
                onComplete: () => {
                    this._pile.hide();
                    this._pile.destroy_all_children();
                },
            });
        }
    }

    place() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || !this._k)
            return;
        const [w] = Paint.notesTabSize(this._k);
        this._tab.set_position(m.x + m.width - w, m.y + TOP);
        this._pile.set_position(m.x + m.width - w - GAP - Math.round(WIDTH * this._k), m.y + TOP);
        for (const actor of [this._pile, this._tab])
            actor.get_parent().set_child_above_sibling(actor, null);
    }

    // The file

    // null when it is there but cannot be read, so it is never overwritten.
    _load() {
        if (!GLib.file_test(FILE, GLib.FileTest.EXISTS))
            return START;
        try {
            const [, bytes] = GLib.file_get_contents(FILE);
            return new TextDecoder('utf-8', {fatal: true}).decode(bytes);
        } catch {
            return null;
        }
    }

    // change(lines) edits the list of lines in place. Reads the file again
    // first, and gives up if the row moved in the meantime.
    _edit(row, change) {
        const lines = this._load()?.split('\n');
        if (lines && (!row || row.line < 0 || lines[row.line] === row.raw)) {
            change(lines);
            try {
                GLib.mkdir_with_parents(FOLDER, 0o700);
                GLib.file_set_contents(FILE, lines.join('\n'));
            } catch (error) {
                Main.notifyError('Could not save your notes', error.message);
            }
        }
        this._draw();
    }

    _watch() {
        if (this._monitor)
            return;
        GLib.mkdir_with_parents(FOLDER, 0o700);
        this._monitor = Gio.File.new_for_path(FILE).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitor.connect('changed', () => this._later(() => {
            if (this._shown && !this._editor && this._load() !== this._text)
                this._draw();
        }));
    }

    _unwatch() {
        this._monitor?.cancel();
        this._monitor = null;
    }

    _later(act) {
        if (this._laterId)
            GLib.source_remove(this._laterId);
        this._laterId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this._laterId = 0;
            act();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Drawing

    _draw() {
        this._text = this._load();
        this._pile.destroy_all_children();
        const notes = this._text === null
            ? [{title: 'Notes', broken: true, rows: []}] : parse(this._text || START);
        this._pile.style = `font-size: ${Math.round(16 * this._k)}px; spacing: ${Math.round(GAP * this._k)}px;`;
        notes.slice(0, MAX_NOTES).forEach((note, i) => this._pile.add_child(this._note(note, i)));
    }

    _note(note, i) {
        const sheet = new St.Widget({layout_manager: new Clutter.BinLayout(), reactive: true});
        sheet.width = Math.round(WIDTH * this._k);
        sheet.set_pivot_point(0.5, 0.5);
        sheet.rotation_angle_z = TILT[i];
        const paper = new St.Widget({style_class: `softclub-paper p${PAPER[i]}`, x_expand: true, y_expand: true});
        sheet.add_child(new St.Widget({style_class: 'softclub-paper-shade', x_expand: true, y_expand: true}));
        sheet.add_child(paper);
        // The photo is stretched to the note, however long that gets.
        paper.connect('notify::allocation', () => {
            const size = `background-size: ${Math.round(paper.width)}px ${Math.round(paper.height)}px;`;
            if (paper.style !== size)
                paper.style = size;
        });
        const box = new St.BoxLayout({
            style_class: 'softclub-note',
            orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_expand: true,
        });
        sheet.add_child(box);

        const small = (icon, name, act) => {
            const button = new St.Button({
                style_class: 'softclub-note-tool', accessible_name: name, can_focus: true,
                child: new St.Icon({icon_name: icon}),
            });
            button.connect('clicked', act);
            return button;
        };
        const head = new St.BoxLayout({style_class: 'softclub-note-head'});
        const title = new St.Button({
            style_class: 'softclub-note-title', label: note.title, x_expand: true,
            x_align: Clutter.ActorAlign.FILL, accessible_name: `Rename ${note.title}`,
        });
        title.child?.set_x_align?.(Clutter.ActorAlign.START);
        head.add_child(title);
        box.add_child(head);
        if (note.broken) {
            box.add_child(new St.Label({text: 'The notes file cannot be read'}));
            return sheet;
        }
        title.connect('clicked', () => this._write(title, note.title, text => this._edit(null, lines => {
            if (note.line >= 0 && /^#/.test(lines[note.line] ?? ''))
                lines[note.line] = `# ${text}`;
        })));
        if (note.rows.some(row => row.done)) {
            head.add_child(small('edit-clear-all-symbolic', 'Remove ticked lines', () => this._edit(null, lines => {
                for (const row of note.rows.filter(r => r.done).reverse()) {
                    if (lines[row.line] === row.raw)
                        lines.splice(row.line, 1);
                }
            })));
        }
        const add = small('list-add-symbolic', 'Add a line', () => this._add(sheet, note));
        head.add_child(add);

        for (const row of note.rows.slice(0, MAX_ROWS))
            box.add_child(this._row(row));
        const hidden = note.rows.length - MAX_ROWS;
        if (hidden > 0)
            box.add_child(new St.Label({style_class: 'softclub-note-more', text: `${hidden} more in the file`}));
        if (!note.rows.length) {
            const empty = new St.Button({
                style_class: 'softclub-note-row softclub-note-more', label: 'Add a line',
                x_align: Clutter.ActorAlign.START,
            });
            empty.connect('clicked', () => this._add(sheet, note));
            box.add_child(empty);
        }
        return sheet;
    }

    _row(row) {
        const label = new St.Label({y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        label.clutter_text.line_wrap = true;
        const words = GLib.markup_escape_text(row.text, -1);
        label.clutter_text.set_markup(row.done ? `<s>${words}</s>` : words);
        label.opacity = row.done ? 165 : 255;
        const tick = new St.Bin({
            style_class: 'softclub-tick', y_align: Clutter.ActorAlign.START,
            child: new St.Icon({icon_name: 'object-select-symbolic', opacity: row.done ? 255 : 0}),
        });
        const line = new St.BoxLayout({style_class: 'softclub-note-line', x_expand: true});
        line.add_child(tick);
        line.add_child(label);
        const button = new St.Button({
            style_class: 'softclub-note-row', child: line, can_focus: true, x_expand: true,
            accessible_name: `${row.text}${row.done ? ', done' : ''}`,
        });
        button.connect('clicked', () => this._edit(row, lines => {
            lines[row.line] = ticked(row.raw, !row.done);
        }));
        return button;
    }

    _add(sheet, note) {
        this._write(sheet, '', text => this._edit(null, lines => {
            // Find the note again by its title, in case the file changed.
            const fresh = parse(lines.join('\n'));
            const same = fresh.find(n => n.line === note.line && n.title === note.title) ??
                fresh.find(n => n.title === note.title);
            lines.splice((same?.last ?? lines.length - 1) + 1, 0, `- [ ] ${text}`);
        }), true);
    }

    // A text box over the title, or along the bottom of the note.
    _write(actor, text, save, below = false) {
        this._editor?.destroy();
        const entry = new St.Entry({
            style_class: 'softclub-note-entry', text, can_focus: true,
            hint_text: below ? 'Type, then press Enter' : 'Title',
        });
        const finish = () => {
            const words = entry.text.replace(/\s+/g, ' ').trim();
            editor.destroy();
            if (words && words !== text)
                save(words);
        };
        const editor = this._editor = new Overlay({
            onOutside: finish, onClose: () => (this._editor = null),
        });
        const [x, y] = actor.get_transformed_position();
        const [w, h] = actor.get_transformed_size();
        const height = Math.round(38 * this._k);
        entry.style = `font-size: ${Math.round(16 * this._k)}px;`;
        entry.set_position(Math.round(x), Math.round(below ? y + h - 4 : y + (h - height) / 2));
        entry.set_size(Math.round(below ? w : Math.max(w, 150)), height);
        editor.root.add_child(entry);
        entry.clutter_text.connect('activate', finish);
        entry.clutter_text.set_selection(0, -1);
        global.stage.set_key_focus(entry.clutter_text);
        // Esc closes the sheet but leaves the box, so take that away as well.
        entry.clutter_text.connect('key-focus-out', () => this._later(() => editor.destroy()));
    }

    destroy() {
        this._editor?.destroy();
        if (this._laterId)
            GLib.source_remove(this._laterId);
        this._laterId = 0;
        this._unwatch();
        this._pile.destroy();
        this._tab.destroy();
        this._pile = this._tab = this._tabArea = this._settings = null;
    }
}
