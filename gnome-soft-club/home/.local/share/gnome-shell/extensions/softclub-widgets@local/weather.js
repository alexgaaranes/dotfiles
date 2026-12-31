// Weather pass: today's weather on a boarding pass, tomorrow on the
// stub. Asks Open-Meteo about once an hour, and only after a city is chosen.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup';
import St from 'gi://St';

import {isDark, use12h} from './look.js';
import * as Paint from './paint.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

const HOUR = 3600, RETRY = 15 * 60, TOO_OLD = 6 * HOUR;
const SKY = [
    [0, 'Clear'], [1, 'Mostly clear'], [2, 'Partly cloudy'], [3, 'Cloudy'], [48, 'Fog'],
    [57, 'Drizzle'], [67, 'Rain'], [77, 'Snow'], [82, 'Showers'], [86, 'Snow showers'], [99, 'Thunderstorm'],
];

const now = () => Date.now() / 1000;

// Kept here so locking the screen, which restarts the extension, does not ask again.
const kept = {key: '', at: 0, tried: 0, data: null};

export class Weather {
    constructor(card, settings, desktop) {
        this._settings = settings;
        this._desktop = desktop;
        this._area = new St.DrawingArea();
        this._area.connect('repaint', () => {
            const cr = this._area.get_context();
            Paint.weather(cr, this._facts(), this._scale, isDark(this._settings, 'weather-finish'));
            cr.$dispose();
        });
        card.add_child(this._area);
    }

    sync(scale) {
        this.on = this._settings.get_boolean('show-weather');
        this._scale = scale;
        this._area.set_size(...Paint.weatherSize(scale));
        this._area.queue_repaint();
        this.tick();
    }

    // Once a minute.
    tick() {
        if (!this.on)
            return;
        const [city, latitude, longitude] = this._settings.get_value('weather-place').deepUnpack();
        const key = city ? `${latitude.toFixed(2)},${longitude.toFixed(2)}` : '';
        if (key !== kept.key) {
            Object.assign(kept, {key, at: 0, tried: 0, data: null});
            this._area.queue_repaint();
        }
        if (key && now() - kept.at > HOUR && now() - kept.tried > RETRY &&
            Gio.NetworkMonitor.get_default().network_available)
            this._fetch(key).catch(error => console.log(`Soft Club weather: ${error.message}`));
        if (this._shownHour !== new Date().getHours())
            this._area.queue_repaint();
    }

    async _fetch(key) {
        kept.tried = now();
        const [latitude, longitude] = key.split(',');
        this._session ??= new Soup.Session({timeout: 20});
        this._cancel ??= new Gio.Cancellable();
        const message = Soup.Message.new('GET', 'https://api.open-meteo.com/v1/forecast' +
            `?latitude=${latitude}&longitude=${longitude}&timezone=auto&forecast_days=2` +
            '&current=temperature_2m,apparent_temperature,weather_code' +
            '&hourly=precipitation_probability' +
            '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunset');
        const bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_LOW, this._cancel);
        if (message.get_status() !== Soup.Status.OK)
            throw new Error(`answer ${message.get_status()}`);
        const data = JSON.parse(new TextDecoder().decode(bytes.get_data()));
        if (!data.current || !data.daily || !data.hourly)
            throw new Error('unexpected answer');
        if (key !== kept.key)
            return; // the city changed meanwhile
        kept.data = data;
        kept.at = now();
        this._area?.queue_repaint();
    }

    // What the pass should say right now.
    _facts() {
        this._shownHour = new Date().getHours();
        const [city] = this._settings.get_value('weather-place').deepUnpack();
        const data = now() - kept.at < TOO_OLD ? kept.data : null;
        if (!data) {
            return {
                city: city || 'Weather pass', temperature: '--', sky: city ? 'No weather yet' : 'Choose your city',
                feels: city ? 'Trying again soon' : 'in the Soft Club settings',
                fields: [['High', '--'], ['Low', '--'], ['Rain', '--'], ['Sunset', '--']], tomorrow: '--', bars: [],
            };
        }
        const degrees = value => {
            if (!Number.isFinite(value))
                return '--';
            const fahrenheit = this._settings.get_string('weather-unit') === 'f';
            return `${Math.round(fahrenheit ? value * 1.8 + 32 : value)}°`;
        };
        const {current, daily, hourly} = data;
        let sunset = daily.sunset?.[0]?.slice(11, 16) ?? '--';
        if (use12h(this._settings, this._desktop) && sunset !== '--')
            sunset = `${(Number(sunset.slice(0, 2)) + 11) % 12 + 1}${sunset.slice(2)}`;
        const rain = daily.precipitation_probability_max?.[0];
        // Tomorrow in twelve bars of two hours.
        const hours = hourly.precipitation_probability?.slice(24, 48) ?? [];
        const bars = Array.from({length: 12}, (_, i) => Math.max(hours[i * 2] ?? 0, hours[i * 2 + 1] ?? 0) / 100);
        return {
            city, temperature: degrees(current.temperature_2m),
            sky: SKY.find(([code]) => current.weather_code <= code)?.[1] ?? '',
            feels: `Feels like ${degrees(current.apparent_temperature)}`,
            fields: [['High', degrees(daily.temperature_2m_max?.[0])], ['Low', degrees(daily.temperature_2m_min?.[0])],
                ['Rain', Number.isFinite(rain) ? `${rain}%` : '--'], ['Sunset', sunset]],
            tomorrow: degrees(daily.temperature_2m_max?.[1]), bars,
        };
    }

    destroy() {
        this._cancel?.cancel();
        this._session?.abort();
        this._session = this._cancel = this._area = null;
    }
}
