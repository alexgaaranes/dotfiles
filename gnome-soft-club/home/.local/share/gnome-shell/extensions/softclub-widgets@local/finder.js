// Search for the flip phone: the same sources, order and on/off choices as the
// search behind the Super key. Only made while the phone is open.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as ParentalControls from 'resource:///org/gnome/shell/misc/parentalControlsManager.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import {AppSearchProvider} from 'resource:///org/gnome/shell/ui/appDisplay.js';
import {loadRemoteSearchProviders} from 'resource:///org/gnome/shell/ui/remoteSearch.js';

const WAIT_MS = 150;
const MOST = 5; // results from one app

export class Finder {
    // onChange() runs whenever results or the busy state change.
    constructor(onChange) {
        this._onChange = onChange;
        this._settings = new Gio.Settings({schema_id: 'org.gnome.desktop.search-providers'});
        const allowed = ParentalControls.getDefault();
        this._sources = [new AppSearchProvider(), ...loadRemoteSearchProviders(this._settings)
            .filter(source => allowed.shouldShowApp(source.appInfo))];
        this._found = new Map();
        this.results = [];
        this.busy = false;
    }

    find(text) {
        this._stop();
        this._terms = text.trim().split(/\s+/).filter(term => term);
        this.stale = true; // what is listed still belongs to the previous words
        if (!this._terms.length) {
            this.results = [];
            this.stale = this.busy = false;
            this._onChange();
            return;
        }
        this.busy = true;
        this._waitId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, WAIT_MS, () => {
            this._waitId = 0;
            this._run();
        });
        this._onChange();
    }

    _run() {
        const cancel = this._cancel = new Gio.Cancellable();
        const terms = this._terms;
        this._found = new Map();
        let left = this._sources.length;
        for (const source of this._sources) {
            this._ask(source, terms, cancel).catch(error => {
                if (!cancel.is_cancelled())
                    console.log(`Soft Club search, ${source.id}: ${error.message}`);
                return [];
            }).then(list => {
                if (cancel.is_cancelled())
                    return;
                left--;
                this._found.set(source, list);
                this.busy = left > 0;
                if (list.length || !left) {
                    this.stale = false;
                    this.results = this._sources.flatMap(s => this._found.get(s) ?? []);
                    this._onChange();
                }
            });
        }
    }

    async _ask(source, terms, cancel) {
        const ids = source.filterResults(await source.getInitialResultSet(terms, cancel), MOST);
        if (!ids.length || cancel.is_cancelled())
            return [];
        const metas = await source.getResultMetas(ids, cancel);
        return metas.map(meta => ({source, terms, meta, key: `${source.id} ${meta.id}`}));
    }

    // What the second line says
    static about({source, meta}) {
        const words = meta.description?.trim().split('\n')[0];
        return words || (source.appInfo?.get_name() ?? (meta.id.endsWith('.desktop') ? 'App' : 'Action'));
    }

    static icon({source, meta}, size) {
        return meta.createIcon(size) ?? (source.appInfo
            ? new St.Icon({gicon: source.appInfo.get_icon(), icon_size: size}) : null);
    }

    static open({source, terms, meta}) {
        if (source.isRemoteProvider) {
            source.activateResult(meta.id, terms);
            if (meta.clipboardText)
                St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, meta.clipboardText);
        } else if (meta.id.endsWith('.desktop')) {
            Shell.AppSystem.get_default().lookup_app(meta.id)?.activate();
        } else {
            SystemActions.getDefault().activateAction(meta.id);
        }
    }

    _stop() {
        if (this._waitId)
            GLib.source_remove(this._waitId);
        this._waitId = 0;
        this._cancel?.cancel();
        this._cancel = null;
    }

    destroy() {
        this._stop();
        this._onChange = () => {};
        this._sources = this.results = [];
        this._found.clear();
    }
}
