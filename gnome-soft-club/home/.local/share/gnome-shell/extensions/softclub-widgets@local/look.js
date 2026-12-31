// Which finish a widget wears right now, and what part of the day it is.
import GLib from 'gi://GLib';

export const TIMES = ['morning', 'noon', 'evening', 'night'];

// The latest start that has passed; before the first one it is still the last
// one of yesterday.
export function timeOfDay(settings) {
    const hour = GLib.DateTime.new_now_local().get_hour();
    const starts = TIMES.map(name => [settings.get_int(`${name}-start`), name])
        .sort((a, b) => a[0] - b[0]);
    return (starts.findLast(([start]) => start <= hour) ?? starts.at(-1))[1];
}

// Day and night scenes, when switched on, win over the finish of each widget.
export function isDark(settings, key = 'look') {
    if (settings.get_boolean('scenes')) {
        const scene = settings.get_string('scene');
        return scene === 'auto' ? ['evening', 'night'].includes(timeOfDay(settings)) : scene === 'night';
    }
    const finish = settings.get_string(key);
    return (finish === 'match' ? settings.get_string('look') : finish) === 'dark';
}

export function use12h(settings, desktop) {
    const format = settings.get_string('clock-format');
    return (format === 'system' ? desktop.get_string('clock-format') : format) === '12h';
}
