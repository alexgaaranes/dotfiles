// Spotify over MPRIS, the desktop's standard media interface: no login or
// key needed. Covers are fetched from Spotify's image server and cached.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup';

import {loadInterfaceXML} from 'resource:///org/gnome/shell/misc/fileUtils.js';

import {Quiet} from './quiet.js';

const NAME = 'org.mpris.MediaPlayer2.spotify';
const PATH = '/org/mpris/MediaPlayer2';
const PLAYER = 'org.mpris.MediaPlayer2.Player';
const COVER_HOSTS = ['i.scdn.co', 'image-cdn-ak.spotifycdn.com', 'image-cdn-fa.spotifycdn.com'];
const MAX_CACHED_COVERS = 60;
const START_MS = 4000, CHECK_MS = 2500, HUSH_MS = 4000, LAUNCH_MS = 30000;

const PlayerProxy = Gio.DBusProxy.makeProxyWrapper(loadInterfaceXML(PLAYER));
Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

export class Spotify {
    constructor(onChanged) {
        this._onChanged = onChanged;
        this._quiet = new Quiet();
        this._cancel = new Gio.Cancellable();
        this._position = 0;
        this._positionAt = 0;
        this._url = '';
        this.cover = null;
        this._cacheDir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'softclub-widgets']);

        this._proxy = new PlayerProxy(Gio.DBus.session, NAME, PATH, (proxy, error) => {
            if (error || this._cancel.is_cancelled())
                return;
            this._ids = [
                proxy.connect('g-properties-changed', () => this._sync()),
                proxy.connect('notify::g-name-owner', () => this._sync()),
            ];
            this._sync();
        }, this._cancel);
        this._seekedId = Gio.DBus.session.signal_subscribe(NAME, PLAYER, 'Seeked', PATH, null,
            Gio.DBusSignalFlags.NONE, () => this.refreshPosition());
    }

    get running() {
        return !!this._proxy.g_name_owner;
    }

    get playing() {
        return this.running && this._proxy.PlaybackStatus === 'Playing';
    }

    _sync() {
        const raw = (this.running && this._proxy.Metadata) || {};
        const get = key => raw[key]?.deepUnpack();
        this.trackId = get('mpris:trackid') ?? '';
        this.title = get('xesam:title') || '';
        this.artist = [get('xesam:artist') ?? []].flat().join(', ');
        this.album = get('xesam:album') || '';
        this.length = Number(get('mpris:length') ?? 0);

        const url = get('mpris:artUrl') || '';
        if (url !== this._url) {
            this._url = url;
            this.cover = null;
            this._loadCover(url).catch(e => {
                if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    console.warn(`Soft Club Widgets: no cover: ${e.message}`);
            });
        }
        if (this.running && this._pending) {
            const uri = this._pending;
            this._pending = null;
            this._wait(START_MS, () => this.running && this.playUri(uri));
        }
        this.refreshPosition();
        this._onChanged();
    }

    async _loadCover(url) {
        // Some Spotify versions report a page address for the image.
        const address = url.replace('https://open.spotify.com/image/', 'https://i.scdn.co/image/');
        const uri = address ? GLib.Uri.parse(address, GLib.UriFlags.NONE) : null;
        if (uri?.get_scheme() !== 'https' || !COVER_HOSTS.includes(uri.get_host()))
            return;

        const sum = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, address, -1);
        const path = GLib.build_filenamev([this._cacheDir, `${sum}.img`]);
        if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
            this._session ??= new Soup.Session({timeout: 15});
            const message = Soup.Message.new('GET', address);
            const bytes = await this._session.send_and_read_async(
                message, GLib.PRIORITY_DEFAULT, this._cancel);
            if (message.get_status() !== Soup.Status.OK)
                throw new Error(`server answered ${message.get_status()}`);
            this._trimCache();
            GLib.mkdir_with_parents(this._cacheDir, 0o700);
            GLib.file_set_contents(path, bytes.get_data());
        }
        if (url === this._url && !this._cancel.is_cancelled()) {
            this.cover = path;
            this._onChanged();
        }
    }

    // Only ever removes covers this widget saved itself.
    _trimCache() {
        const dir = Gio.File.new_for_path(this._cacheDir);
        if (!dir.query_exists(null))
            return;
        const covers = [...dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null)]
            .map(info => info.get_name()).filter(name => /^[0-9a-f]{64}\.img$/.test(name));
        if (covers.length >= MAX_CACHED_COVERS)
            covers.forEach(name => dir.get_child(name).delete(null));
    }

    // Position is not announced, so read it once and count on from there.
    refreshPosition() {
        if (!this.running)
            return;
        Gio.DBus.session.call(NAME, PATH, 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', [PLAYER, 'Position']), null,
            Gio.DBusCallFlags.NO_AUTO_START, 2000, this._cancel, (bus, result) => {
                try {
                    const [value] = bus.call_finish(result).deepUnpack();
                    this._position = Number(value.deepUnpack());
                    this._positionAt = GLib.get_monotonic_time();
                    this._onChanged();
                } catch {
                    // Spotify closed or did not answer; the bar just stays put.
                }
            });
    }

    get progress() {
        if (!this.length)
            return 0;
        const extra = this.playing ? GLib.get_monotonic_time() - this._positionAt : 0;
        return Math.min(1, Math.max(0, (this._position + extra) / this.length));
    }

    _call(method, args = null) {
        Gio.DBus.session.call(NAME, PATH, PLAYER, method, args, null,
            Gio.DBusCallFlags.NO_AUTO_START, 2000, this._cancel, (bus, result) => {
                try {
                    bus.call_finish(result);
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`Soft Club Widgets: ${method}: ${e.message}`);
                }
            });
    }

    open() {
        if (!this._pending)
            this._quiet.stop();
        Shell.AppSystem.get_default().lookup_app('spotify.desktop')?.activate();
    }

    playPause() {
        if (this.running)
            this._call('PlayPause');
        else
            this.open();
    }

    // Plays a playlist or album, given as spotify:album:… or spotify:playlist:…
    // If Spotify is closed it is started first, and gets the link once it is up.
    playUri(uri) {
        if (this.running) {
            this._quiet.start(HUSH_MS);
            this._call('OpenUri', new GLib.Variant('(s)', [uri]));
            // Some versions only open the page, so press play if nothing starts.
            this._wait(CHECK_MS, () => this.running && !this.playing && this._call('Play'));
            return;
        }
        this._pending = uri;
        this._quiet.start(LAUNCH_MS, {starting: true});
        this.open();
    }

    _wait(delay, act) {
        if (this._waitId)
            GLib.source_remove(this._waitId);
        this._waitId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._waitId = 0;
            act();
            return GLib.SOURCE_REMOVE;
        });
    }

    next() {
        if (this.running)
            this._call('Next');
    }

    previous() {
        if (this.running)
            this._call('Previous');
    }

    seek(fraction) {
        if (!this.running || !this.length || !GLib.Variant.is_object_path(this.trackId))
            return;
        this._call('SetPosition', new GLib.Variant('(ox)',
            [this.trackId, Math.round(this.length * fraction)]));
    }

    destroy() {
        this._cancel.cancel();
        this._quiet.stop();
        if (this._waitId)
            GLib.source_remove(this._waitId);
        this._waitId = 0;
        this._ids?.forEach(id => this._proxy.disconnect(id));
        Gio.DBus.session.signal_unsubscribe(this._seekedId);
        this._session?.abort();
        this._onChanged = () => {};
    }
}
