// One window for every part of Soft Club. Changes apply straight away.
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Soup from 'gi://Soup';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SIZES = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']];
const MAX_RECORDS = 24;
const COVERS = GLib.build_filenamev([GLib.get_user_data_dir(), 'softclub', 'covers']);
const CARDS = ['pos', 'player', 'board', 'weather', 'timer', 'monitor', 'caption'];
const FINISHES = [['match', 'Same as the glass'], ['silver', 'Silver'], ['dark', 'Dark']];

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

export default class SoftClubPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(700, 780);
        window.search_enabled = true;
        this._widgets(window, settings);
        this._desktop(window, settings);
        this._general(window, settings);
    }

    _page(window, title, icon) {
        const page = new Adw.PreferencesPage({title, icon_name: icon});
        window.add(page);
        return page;
    }

    // A group of rows. Given a key, it becomes one switch that opens its options.
    _group(page, settings, title, subtitle, key) {
        const group = new Adw.PreferencesGroup();
        page.add(group);
        let box = group;
        if (key) {
            box = new Adw.ExpanderRow({title, subtitle, show_enable_switch: true});
            settings.bind(key, box, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);
            box.expanded = false;
            group.add(box);
        } else {
            group.title = title;
            group.description = subtitle;
        }
        const add = row => key ? box.add_row(row) : box.add(row);
        return {
            toggle: (name, text, more = '') => {
                const row = new Adw.SwitchRow({title: text, subtitle: more});
                settings.bind(name, row, 'active', Gio.SettingsBindFlags.DEFAULT);
                add(row);
            },
            choice: (name, text, options, more = '') => {
                const row = new Adw.ComboRow({
                    title: text, subtitle: more, model: Gtk.StringList.new(options.map(o => o[1])),
                });
                const show = () => {
                    row.selected = Math.max(0, options.findIndex(o => o[0] === settings.get_string(name)));
                };
                show();
                settings.connect(`changed::${name}`, show);
                row.connect('notify::selected', () => {
                    const [value] = options[row.selected] ?? [];
                    if (value && value !== settings.get_string(name))
                        settings.set_string(name, value);
                });
                add(row);
            },
            number: (name, text, low, high, more = '') => {
                const row = Adw.SpinRow.new_with_range(low, high, 1);
                row.set({title: text, subtitle: more});
                settings.bind(name, row, 'value', Gio.SettingsBindFlags.DEFAULT);
                add(row);
            },
            text: (name, text) => {
                const row = new Adw.EntryRow({title: text, show_apply_button: true, text: settings.get_string(name)});
                row.connect('apply', () => settings.set_string(name, row.text));
                add(row);
            },
            row: add,
        };
    }

    _widgets(window, settings) {
        const page = this._page(window, 'Widgets', 'view-app-grid-symbolic');

        const clock = this._group(page, settings, 'Clock', 'Time in four styles', 'show-clock');
        clock.choice('clock-style', 'Style',
            [['bold', 'Bold'], ['wide', 'Wide'], ['chrome', 'Chrome'], ['ascii', 'ASCII']]);
        clock.choice('clock-format', 'Hours',
            [['system', 'Same as GNOME'], ['12h', '12-hour'], ['24h', '24-hour']], 'Also used by the departure board');

        const player = this._group(page, settings, 'Spotify player', 'Spinning record with controls', 'show-player');
        player.toggle('detached', 'In its own card', 'ASCII clock always does this');
        player.choice('cover', 'Album cover', [['label', 'On the record label'], ['full', 'Fills the record']]);
        player.toggle('spin', 'Spin the record');
        player.toggle('spin-on-battery', 'Spin on battery power');

        this._records(page, settings);

        const both = this._group(page, settings, '', 'Shared by the clock and player card');
        both.toggle('show-date', 'Date');
        both.toggle('show-battery', 'Battery');
        both.choice('size', 'Size', SIZES);
        both.choice('font', 'Text font', [['nimbus', 'Nimbus Sans'], ['michroma', 'Michroma']]);

        const board = this._group(page, settings, 'Departure board', 'Your next calendar events', 'show-board');
        board.choice('board-size', 'Size', SIZES);
        board.number('board-rows', 'Events shown', 2, 8);
        board.toggle('board-flip', 'Flip the letters', 'Only when an event changes');

        const weather = this._group(page, settings, 'Weather pass', 'Today and tomorrow, from Open-Meteo', 'show-weather');
        this._cityRow(settings, weather.row);
        weather.choice('weather-finish', 'Finish', FINISHES);
        weather.choice('weather-unit', 'Temperature', [['c', 'Celsius'], ['f', 'Fahrenheit']]);
        weather.choice('weather-size', 'Size', SIZES);

        const timer = this._group(page, settings, 'Focus timer', 'Hides the other widgets and holds messages while you focus', 'show-timer');
        timer.choice('timer-finish', 'Finish', FINISHES);
        timer.choice('timer-size', 'Size', SIZES);
        timer.number('focus-minutes', 'Focus minutes', 1, 99);
        timer.number('break-minutes', 'Break minutes', 1, 99);
        timer.number('long-break-minutes', 'Long break minutes', 1, 99, 'After four rounds of focus');
        timer.toggle('timer-chime', 'Chime at the end', 'Plays even if UI Sounds is off');
        timer.toggle('timer-auto', 'Start the next one by itself');

        const monitor = this._group(page, settings, 'System monitor', 'Small player with live readings', 'show-monitor');
        monitor.choice('monitor-finish', 'Finish', FINISHES);
        monitor.choice('monitor-size', 'Size', SIZES);
        monitor.toggle('monitor-cpu', 'Processor');
        monitor.toggle('monitor-memory', 'Memory');
        monitor.toggle('monitor-temperature', 'Processor temperature');
        monitor.number('monitor-seconds', 'Seconds between readings', 1, 60, 'Higher uses less battery');

        const notes = this._group(page, settings, 'Sticky notes', 'Behind a tab on the right edge', 'show-notes');
        notes.choice('notes-size', 'Size', SIZES);
        notes.row(this._notesRow(window));

        const caption = this._group(page, settings, 'Caption text', 'Small print and crosshairs', 'show-caption');
        caption.choice('caption-size', 'Size', SIZES);
        caption.text('caption-title', 'Title');
        caption.text('caption-line-1', 'First line');
        caption.text('caption-line-2', 'Second line');
        caption.toggle('caption-crosses', 'Crosshairs');
    }

    // Paste a link and press Enter: the name and cover come from Spotify's public
    // link previews, which need no login. Each record can be renamed or removed.
    _records(page, settings) {
        const group = new Adw.PreferencesGroup({
            title: 'Vinyl selector', description: 'Opens when you click the record on the player',
        });
        page.add(group);
        const read = () => settings.get_value('records').deepUnpack();
        const save = list => settings.set_value('records', new GLib.Variant('a(sss)', list));

        const layouts = [['row', 'Row of vinyls'], ['fan', 'Fan of sleeves'], ['crate', 'Crate of sleeves']];
        const layout = new Adw.ComboRow({title: 'Layout', model: Gtk.StringList.new(layouts.map(l => l[1]))});
        const showLayout = () => (layout.selected = layouts.findIndex(l => l[0] === settings.get_string('record-layout')));
        showLayout();
        settings.connect('changed::record-layout', showLayout);
        layout.connect('notify::selected', () => {
            const [value] = layouts[layout.selected] ?? [];
            if (value && value !== settings.get_string('record-layout'))
                settings.set_string('record-layout', value);
        });
        group.add(layout);

        const HINT = 'Paste a Spotify playlist or album link, then press Enter';
        const add = new Adw.EntryRow({title: HINT, show_apply_button: true});
        group.add(add);
        const session = new Soup.Session({timeout: 20});
        add.connect('apply', async () => {
            const link = add.text.trim();
            const [, kind, id] = link.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(album|playlist)\/([A-Za-z0-9]+)/) ??
                link.match(/^spotify:(album|playlist):([A-Za-z0-9]+)$/) ?? [];
            const uri = `spotify:${kind}:${id}`;
            if (!kind)
                add.title = 'That is not a playlist or album link';
            else if (read().some(record => record[0] === uri))
                add.title = 'That one is already here';
            else if (read().length >= MAX_RECORDS)
                add.title = `There is room for ${MAX_RECORDS}. Remove one first`;
            else
                add.title = 'Looking it up…';
            if (add.title !== 'Looking it up…')
                return;
            add.sensitive = false;
            let name = '', cover = '';
            try {
                [name, cover] = await this._lookUp(session, kind, id);
                add.title = HINT;
            } catch {
                add.title = 'Added, but Spotify gave no name or cover. You can type a name';
            }
            save([...read(), [uri, name, cover]]);
            add.text = '';
            add.sensitive = true;
        });

        let rows = [];
        const show = () => {
            rows.forEach(row => group.remove(row));
            rows = read().map(([uri, name, cover]) => {
                const row = new Adw.EntryRow({
                    title: uri.includes(':album:') ? 'Album' : 'Playlist', text: name, show_apply_button: true,
                });
                row.connect('apply', () => save(read().map(r => r[0] === uri ? [uri, row.text.trim(), cover] : r)));
                const remove = new Gtk.Button({
                    icon_name: 'user-trash-symbolic', tooltip_text: 'Remove', valign: Gtk.Align.CENTER, css_classes: ['flat'],
                });
                remove.connect('clicked', () => {
                    save(read().filter(r => r[0] !== uri));
                    if (cover && GLib.path_get_dirname(cover) === COVERS)
                        GLib.unlink(cover);
                });
                row.add_suffix(remove);
                group.add(row);
                return row;
            });
        };
        show();
        // Wait until the button or row that made the change is done with it.
        settings.connect('changed::records', () => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            show();
            return GLib.SOURCE_REMOVE;
        }));
    }

    async _lookUp(session, kind, id) {
        const get = async address => {
            const message = Soup.Message.new('GET', address);
            const bytes = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null);
            if (message.get_status() !== Soup.Status.OK)
                throw new Error(`answer ${message.get_status()}`);
            return bytes.get_data();
        };
        const page = encodeURIComponent(`https://open.spotify.com/${kind}/${id}`);
        const facts = JSON.parse(new TextDecoder().decode(await get(`https://open.spotify.com/oembed?url=${page}`)));
        let cover = '';
        // Only from Spotify's own image servers.
        if (/^https:\/\/[a-z0-9.-]+\.(scdn\.co|spotifycdn\.com)\//.test(facts.thumbnail_url ?? '')) {
            try {
                const image = await get(facts.thumbnail_url);
                GLib.mkdir_with_parents(COVERS, 0o700);
                const path = GLib.build_filenamev([COVERS, `${kind}-${id}.img`]);
                GLib.file_set_contents(path, image);
                cover = path;
            } catch {
                // The name alone is still useful.
            }
        }
        return [String(facts.title ?? ''), cover];
    }

    // Type a city, press Enter, then pick the right one from the matches.
    _cityRow(settings, add) {
        const row = new Adw.EntryRow({show_apply_button: true});
        const place = () => settings.get_value('weather-place').deepUnpack()[0];
        const show = () => {
            row.title = place() ? `City: ${place()}. Type to change it` : 'Type your city, then press Enter';
        };
        show();
        settings.connect('changed::weather-place', show);
        add(row);
        const matches = Array.from({length: 5}, () => {
            const match = new Adw.ActionRow({visible: false, use_markup: false});
            match.add_suffix(new Gtk.Image({icon_name: 'object-select-symbolic', opacity: 0.6}));
            match.connect('activated', () => {
                settings.set_value('weather-place', new GLib.Variant('(sdd)', match._place));
                row.text = '';
                matches.forEach(m => (m.visible = false));
            });
            add(match);
            return match;
        });
        const session = new Soup.Session({timeout: 20});
        row.connect('apply', async () => {
            matches.forEach(m => (m.visible = false));
            let found = [], problem = 'No city with that name';
            try {
                const name = encodeURIComponent(row.text.trim());
                const message = Soup.Message.new('GET',
                    `https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&name=${name}`);
                const bytes = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null);
                found = JSON.parse(new TextDecoder().decode(bytes.get_data())).results ?? [];
            } catch {
                problem = 'Could not reach the weather service';
            }
            found.forEach((city, i) => {
                matches[i]._place = [city.name, city.latitude, city.longitude];
                matches[i].set({
                    title: city.name, subtitle: [city.admin2, city.admin1, city.country].filter(Boolean).join(', '),
                    activatable: true, visible: true,
                });
            });
            if (!found.length)
                matches[0].set({title: problem, subtitle: '', activatable: false, visible: true});
        });
    }

    _desktop(window, settings) {
        const page = this._page(window, 'Desktop', 'preferences-desktop-wallpaper-symbolic');

        const photos = this._group(page, settings, 'Photos by time of day',
            'Off brings back your earlier wallpaper', 'photos');
        for (const [name, title] of [['morning', 'Morning'], ['noon', 'Noon'], ['evening', 'Evening'], ['night', 'Night']]) {
            photos.number(`${name}-start`, `${title} starts at`, 0, 23, 'Hour, from 0 to 23');
            photos.row(this._photoRow(window, settings, `${name}-photo`, `${title} photo`));
        }

        const phone = this._group(page, settings, 'Flip phone', 'Keys 1 to 9 open an app, typing searches', 'show-phone');
        phone.row(this._shortcutRow(window, settings, 'phone-shortcut'));
        phone.choice('phone-size', 'Size', SIZES);
        this._appRows(settings, phone.row);

        const parts = this._group(page, settings, 'Pop-ups and pointer', '');
        parts.toggle('case-switcher', 'Floppy disk window switcher', 'Alt+Tab. Off brings back the normal one');
        parts.choice('switcher-layout', 'Floppy disks', [['drive', 'Disk drive'], ['row', 'Side by side'], ['box', 'Filed disks']]);
        parts.toggle('outline-icons', 'Outline icons in the top bar', 'Off brings back the earlier ones');
        parts.toggle('show-osd', 'Glossy volume bar', 'Also for brightness');
        parts.toggle('silver-cursor', 'Silver pointer', 'Off brings back your earlier pointer');

        const pager = this._group(page, settings, 'Pager notifications', 'Off brings back the normal pop-ups', 'show-pager');
        pager.choice('pager-finish', 'Finish', FINISHES);
        pager.choice('pager-size', 'Size', SIZES);
        pager.toggle('pager-sound', 'Pager sound', 'Beeps when a message pops up');
        pager.choice('pager-tone', 'Sound', [['beeps', 'Beeps'], ['tune', 'Tune'], ['warble', 'Warble'],
            ['steps', 'Three notes'], ['scale', 'Scale'], ['long', 'Long beeps']], 'Plays when you pick one');
        pager.row(this._testRow());

        const sounds = this._group(page, settings, 'UI Sounds', 'Also in the quick settings menu', 'ui-sounds');
        sounds.choice('sounds-mode', 'When to play', [
            ['minimal', 'Menus, workspaces, windows'], ['full', 'Also buttons, switches, rows'],
        ]);
    }

    _notesRow(window) {
        const row = new Adw.ActionRow({
            title: 'Notes file', subtitle: 'Plain text. Add a line like "# Ideas" for another note, up to four',
        });
        const button = new Gtk.Button({label: 'Open', valign: Gtk.Align.CENTER});
        button.connect('clicked', () => {
            const folder = GLib.build_filenamev([GLib.get_user_data_dir(), 'softclub']);
            const path = GLib.build_filenamev([folder, 'notes.md']);
            if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
                GLib.mkdir_with_parents(folder, 0o700);
                GLib.file_set_contents(path, '# Today\n\n# Later\n');
            }
            new Gtk.FileLauncher({file: Gio.File.new_for_path(path)}).launch(window, null, null);
        });
        row.add_suffix(button);
        return row;
    }

    // Click, then press the new keys. Backspace switches the shortcut off.
    _shortcutRow(window, settings, key) {
        const row = new Adw.ActionRow({title: 'Shortcut', subtitle: 'Click to change it', activatable: true});
        const label = new Adw.ShortcutLabel({disabled_text: 'None', valign: Gtk.Align.CENTER});
        row.add_suffix(label);
        const show = () => (label.accelerator = settings.get_strv(key)[0] ?? '');
        show();
        settings.connect(`changed::${key}`, show);
        row.connect('activated', () => {
            const dialog = new Adw.AlertDialog({
                heading: 'Press the new shortcut', body: 'Esc cancels. Backspace switches it off.',
            });
            dialog.add_response('cancel', 'Cancel');
            const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
            keys.connect('key-pressed', (_c, value, _code, state) => {
                const mask = state & Gtk.accelerator_get_default_mod_mask();
                if (value === Gdk.KEY_Escape) {
                    dialog.close();
                } else if (value === Gdk.KEY_BackSpace && !mask) {
                    settings.set_strv(key, []);
                    dialog.close();
                } else if (mask & ~Gdk.ModifierType.SHIFT_MASK && Gtk.accelerator_valid(value, mask)) {
                    settings.set_strv(key, [Gtk.accelerator_name(value, mask)]);
                    dialog.close();
                }
                return Gdk.EVENT_STOP;
            });
            dialog.add_controller(keys);
            // Let shortcuts GNOME already uses reach this window while it listens.
            const surface = window.get_surface();
            surface?.inhibit_system_shortcuts?.(null);
            dialog.connect('closed', () => surface?.restore_system_shortcuts?.());
            dialog.present(window);
        });
        return row;
    }

    _appRows(settings, add) {
        const apps = Gio.AppInfo.get_all().filter(app => app.should_show())
            .map(app => [app.get_id(), app.get_display_name()]).sort((a, b) => a[1].localeCompare(b[1]));
        const model = Gtk.StringList.new(['Same as the dock', ...apps.map(app => app[1])]);
        for (let i = 0; i < 9; i++) {
            const row = new Adw.ComboRow({
                title: `Key ${i + 1}`, model, enable_search: true,
                expression: Gtk.PropertyExpression.new(Gtk.StringObject, null, 'string'),
            });
            const current = settings.get_strv('phone-apps')[i];
            row.selected = current ? apps.findIndex(app => app[0] === current) + 1 : 0;
            row.connect('notify::selected', () => {
                const chosen = Array.from({length: 9}, (_, n) => settings.get_strv('phone-apps')[n] ?? '');
                chosen[i] = row.selected ? apps[row.selected - 1][0] : '';
                settings.set_strv('phone-apps', chosen);
            });
            add(row);
        }
    }

    _testRow() {
        const row = new Adw.ActionRow({title: 'Test message', subtitle: 'Shows a sample on the pager'});
        const button = new Gtk.Button({label: 'Send', valign: Gtk.Align.CENTER});
        button.connect('clicked', () => {
            Gio.DBus.session.call('org.freedesktop.Notifications', '/org/freedesktop/Notifications',
                'org.freedesktop.Notifications', 'Notify',
                new GLib.Variant('(susssasa{sv}i)', ['Soft Club', 0, 'preferences-desktop-appearance',
                    'Soft Club', 'This is how your messages will look', [],
                    {transient: new GLib.Variant('b', true)}, -1]),
                null, Gio.DBusCallFlags.NONE, -1, null, null);
        });
        row.add_suffix(button);
        return row;
    }

    _photoRow(window, settings, key, title) {
        const row = new Adw.ActionRow({title, activatable: true});
        row.add_suffix(new Gtk.Image({icon_name: 'document-open-symbolic'}));
        const show = () => {
            row.subtitle = GLib.path_get_basename(settings.get_string(key));
        };
        show();
        settings.connect(`changed::${key}`, show);
        row.connect('activated', () => {
            const filter = new Gtk.FileFilter({name: 'Images'});
            filter.add_mime_type('image/*');
            const dialog = new Gtk.FileDialog({title, default_filter: filter});
            dialog.open(window, null, (_d, result) => {
                try {
                    const path = dialog.open_finish(result).get_path();
                    if (path)
                        settings.set_string(key, path);
                } catch {
                    // Closed without choosing.
                }
            });
        });
        return row;
    }

    _general(window, settings) {
        const page = this._page(window, 'General', 'preferences-system-symbolic');
        const all = this._group(page, settings, 'All widgets', 'Drag a widget to move it. Right-click one for a short menu.');
        all.choice('look', 'Glass', [['silver', 'Silver'], ['dark', 'Dark']]);
        all.toggle('scenes', 'Day and night scenes', 'One finish for every widget, whatever each is set to');
        all.choice('scene', 'Scene', [['auto', 'By time of day'], ['day', 'Day, silver'], ['night', 'Night, dark']],
            'Uses the hours set for the photos: dark from evening, silver from morning');
        all.toggle('locked', 'Lock positions');
        const reset = new Adw.ActionRow({title: 'Starting positions', subtitle: 'Moves every widget back'});
        const button = new Gtk.Button({label: 'Reset', valign: Gtk.Align.CENTER});
        button.connect('clicked', () => {
            for (const card of CARDS) {
                settings.set_int(`${card}-x`, -1);
                settings.set_int(`${card}-y`, -1);
            }
        });
        reset.add_suffix(button);
        all.row(reset);
    }
}
