// Drawing for every part that is not plain St widgets.
// Everything here only needs a Cairo context, so it can be tried out without
// the desktop running. Sizes are for "medium"; k scales them.
import Cairo from 'cairo';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';

const TITLE = 'Michroma';
const TEXT = 'Nimbus Sans';
const MONO = 'Liberation Mono Bold';

function rgb(cr, hex, alpha = 1) {
    const n = parseInt(hex.slice(1), 16);
    cr.setSourceRGBA((n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, alpha);
}

function gradient(cr, y0, y1, stops) {
    const g = new Cairo.LinearGradient(0, y0, 0, y1);
    for (const [at, hex] of stops) {
        const n = parseInt(hex.slice(1), 16);
        g.addColorStopRGBA(at, (n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, 1);
    }
    cr.setSource(g);
}

function rounded(cr, x, y, w, h, r) {
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
    cr.closePath();
}

function layoutFor(cr, font, size) {
    const layout = Pango.Layout.new(PangoCairo.create_context(cr));
    const description = Pango.FontDescription.from_string(font);
    description.set_absolute_size(size * Pango.SCALE);
    layout.set_font_description(description);
    return layout;
}

// Writes text with its middle on y. align: 0 left, 0.5 centre, 1 right.
function write(cr, layout, text, x, y, align = 0) {
    layout.set_text(text, -1);
    const [w, h] = layout.get_pixel_size();
    cr.moveTo(Math.round(x - w * align), Math.round(y - h / 2));
    PangoCairo.show_layout(cr, layout);
    return w;
}

// Departure board

export const COLUMNS = [['Time', 6], ['Event', 16], ['Day', 6], ['Status', 8]];
const CELL = 15, PITCH = 17, FLAP = 26, ROW = 35, GAP = 14, HEAD = 58;
export const CELLS = COLUMNS.reduce((n, [, c]) => n + c, 0);
export const FLIP_MS = 700;

export function boardSize(rows, k) {
    const w = CELLS * PITCH - 2 * COLUMNS.length + GAP * (COLUMNS.length - 1);
    return [Math.ceil(w * k), Math.ceil((HEAD + rows * ROW) * k)];
}

// A row is one string per column plus a colour name for the status.
export function rowCells(row) {
    return COLUMNS.flatMap(([, n], i) => {
        const letters = [...(row?.[i] ?? '').toUpperCase()].slice(0, n);
        return [...letters, ...Array(n - letters.length).fill(' ')];
    });
}

// elapsed is null when still, or the milliseconds since the letters began to turn.
export function board(cr, rows, before, elapsed, k, dark) {
    const [w] = boardSize(rows.length, 1);
    cr.scale(k, k);
    rgb(cr, dark ? '#f2f8f9' : '#12303f');
    write(cr, layoutFor(cr, TITLE, 18), 'Departures', 0, 12);
    const small = layoutFor(cr, TEXT, 15);
    rgb(cr, dark ? '#cfe0e4' : '#2d5160');
    write(cr, small, 'Next events', w, 12, 1);

    const starts = [];
    let x = 0;
    for (const [name, n] of COLUMNS) {
        write(cr, small, name, x, 42);
        for (let i = 0; i < n; i++)
            starts.push(x + i * PITCH);
        x += n * PITCH - 2 + GAP;
    }

    const layout = layoutFor(cr, MONO, 20);
    rows.forEach((row, r) => {
        const y = HEAD + r * ROW;
        rgb(cr, dark ? '#ffffff' : '#12303f', 0.18);
        cr.rectangle(0, y - 0.5, w, 1);
        cr.fill();
        const now = rowCells(row), old = rowCells(before?.[r]);
        now.forEach((letter, i) => {
            const status = i >= CELLS - COLUMNS.at(-1)[1];
            let turn = 1;
            if (elapsed !== null && letter !== old[i])
                turn = Math.max(0, Math.min(1, (elapsed - i * 9 - r * 40) / 220));
            const shown = turn < 0.5 ? old[i] : letter;
            const colour = !status ? '#eef6f7' : row?.[4] === 'soon' ? '#ff9d70' : '#9fe0ea';
            flap(cr, layout, starts[i], y + 5, shown, colour, turn === 1 ? 1 : Math.abs(turn * 2 - 1));
        });
    });
}

function flap(cr, layout, x, y, letter, colour, open) {
    gradient(cr, y, y + FLAP, [[0, '#21404d'], [0.48, '#19323d'], [0.5, '#081319'], [0.54, '#10252f'], [1, '#15303c']]);
    rounded(cr, x, y, CELL, FLAP, 2);
    cr.fill();
    if (letter === ' ')
        return;
    cr.save();
    cr.translate(0, y + FLAP / 2);
    cr.scale(1, Math.max(0.05, open));
    rgb(cr, colour);
    layout.set_text(letter, -1);
    const [w, h] = layout.get_pixel_size();
    cr.moveTo(x + (CELL - w) / 2, -h / 2);
    PangoCairo.show_layout(cr, layout);
    cr.restore();
    rgb(cr, '#081319', 0.55);
    cr.rectangle(x, y + FLAP / 2 - 0.5, CELL, 1);
    cr.fill();
}

// System monitor

const DARK_BODY = [[0, '#6fa5b2'], [0.3, '#2f6070'], [0.85, '#1a3e4b'], [1, '#37697a']];
const MONITOR_W = 300, LINE = 25, SEGMENTS = 16;

export function monitorSize(lines, k) {
    return [Math.ceil(MONITOR_W * k), Math.ceil((66 + lines * LINE) * k)];
}

// Each line is [name, fraction, text].
export function monitor(cr, lines, k, dark) {
    cr.scale(k, k);
    const h = 66 + lines.length * LINE, lcd = h - 48;
    gradient(cr, 0, h, dark ? DARK_BODY : [[0, '#ffffff'], [0.3, '#d5e1e4'], [0.52, '#a9bec5'], [1, '#dfe9eb']]);
    rounded(cr, 0.75, 0.75, MONITOR_W - 1.5, h - 1.5, 16);
    cr.fillPreserve();
    cr.setLineWidth(1.5);
    rgb(cr, dark ? '#0f2a35' : '#6d8993');
    cr.stroke();
    rgb(cr, '#ffffff', dark ? 0.45 : 0.9);
    rounded(cr, 2, 2, MONITOR_W - 4, h - 4, 15);
    cr.setLineWidth(1);
    cr.stroke();

    gradient(cr, 12, 12 + lcd, [[0, '#8fb9b9'], [0.08, '#bfe0dd'], [1, '#94c3c4']]);
    rounded(cr, 12, 12, MONITOR_W - 24, lcd, 7);
    cr.fillPreserve();
    rgb(cr, '#3f646c');
    cr.stroke();

    const mono = layoutFor(cr, MONO, 17);
    lines.forEach(([name, fraction, text], i) => {
        const y = 21 + (i + 0.5) * LINE;
        rgb(cr, '#0c2a33');
        write(cr, mono, name, 24, y);
        write(cr, mono, text, MONITOR_W - 24, y, 1);
        const lit = Math.round(Math.max(0, Math.min(1, fraction)) * SEGMENTS);
        for (let s = 0; s < SEGMENTS; s++) {
            rgb(cr, '#0c2a33', s < lit ? 1 : 0.13);
            cr.rectangle(66 + s * 9.4, y - 6, 7.4, 12);
            cr.fill();
        }
    });

    rgb(cr, dark ? '#f2f8f9' : '#12303f');
    write(cr, layoutFor(cr, TEXT, 15), 'System', 16, h - 19);
    gradient(cr, h - 25, h - 13, [[0, '#8fa9b1'], [1, '#f4f8f9']]);
    rounded(cr, MONITOR_W - 60, h - 25, 44, 12, 6);
    cr.fillPreserve();
    rgb(cr, '#6d8993');
    cr.stroke();
}

// Caption and crosshairs

export function captionSize(texts, k) {
    const context = PangoCairo.FontMap.get_default().create_context();
    let w = 250;
    texts.forEach((text, i) => {
        const layout = Pango.Layout.new(context);
        const font = Pango.FontDescription.from_string(i ? TEXT : TITLE);
        font.set_absolute_size((i ? 15 : 19) * Pango.SCALE);
        layout.set_font_description(font);
        layout.set_text(text, -1);
        w = Math.max(w, layout.get_pixel_size()[0] + 4);
    });
    return [Math.ceil(w * k), Math.ceil(106 * k)];
}

export function caption(cr, [title, date, one, two], width, k) {
    cr.scale(k, k);
    const w = width / k;
    const big = layoutFor(cr, TITLE, 19), text = layoutFor(cr, TEXT, 15);
    // A dark copy one pixel down keeps it readable on bright photos.
    for (const [offset, colour, alpha] of [[1, '#0a232d', 0.55], [0, '#ffffff', 1]]) {
        rgb(cr, colour, alpha);
        write(cr, big, title, 1, 13 + offset);
        write(cr, text, date, 1, 37 + offset);
        cr.rectangle(1, 52 + offset, w - 2, 1);
        cr.fill();
        write(cr, text, one, 1, 69 + offset);
        write(cr, text, two, 1, 90 + offset);
    }
}

export const CROSS = 36;

export function crosshair(cr) {
    const middle = CROSS / 2;
    for (const [offset, colour, alpha] of [[1, '#0a232d', 0.4], [0, '#ffffff', 0.8]]) {
        rgb(cr, colour, alpha);
        cr.rectangle(0, middle + offset, CROSS - 1, 1);
        cr.rectangle(middle + offset, 0, 1, CROSS - 1);
        cr.fill();
    }
}

// Volume and brightness bar

export const LEVEL_SIZE = [290, 26];
const LEVEL_SEGMENTS = 16;

// value and max as GNOME gives them: anything above 1 is boosted volume.
export function level(cr, value, max) {
    const [w, h] = LEVEL_SIZE;
    const text = 54, step = (w - text) / LEVEL_SEGMENTS;
    const lit = value > 0 ? Math.max(1, Math.round(value / max * LEVEL_SEGMENTS)) : 0;
    const hot = max > 1 ? Math.round(LEVEL_SEGMENTS / max) : LEVEL_SEGMENTS - 2;
    for (let s = 0; s < LEVEL_SEGMENTS; s++) {
        if (s >= lit)
            rgb(cr, '#0c222b');
        else if (s >= hot)
            gradient(cr, 2, h - 2, [[0, '#ffd9c4'], [0.5, '#ee8a52'], [0.52, '#d9541e'], [1, '#ffb48f']]);
        else
            gradient(cr, 2, h - 2, [[0, '#d8f3f6'], [0.5, '#6fb9c6'], [0.52, '#3f8a9a'], [1, '#8fd0da']]);
        rounded(cr, s * step, 2, step - 4, h - 4, 2);
        cr.fill();
    }
    rgb(cr, '#ffffff');
    write(cr, layoutFor(cr, `${TEXT} Bold`, 16), `${Math.round(value * 100)}%`, w, h / 2, 1);
}

// Weather pass

const PASS_W = 640, PASS_H = 222, STUB = 456, EDGE = 6, NOTCH = 10;

export function weatherSize(k) {
    return [Math.ceil((PASS_W + EDGE * 2) * k), Math.ceil((PASS_H + EDGE * 2) * k)];
}

function ticket(cr) {
    const r = 15;
    cr.newPath();
    cr.arc(r, r, r, Math.PI, Math.PI * 1.5);
    cr.arcNegative(STUB, 0, NOTCH, Math.PI, 0);
    cr.arc(PASS_W - r, r, r, -Math.PI / 2, 0);
    cr.arc(PASS_W - r, PASS_H - r, r, 0, Math.PI / 2);
    cr.arcNegative(STUB, PASS_H, NOTCH, 0, Math.PI);
    cr.arc(r, PASS_H - r, r, Math.PI / 2, Math.PI);
    cr.closePath();
}

export function weather(cr, facts, k, dark) {
    const ink = dark ? '#f2f8f9' : '#12303f', soft = dark ? '#cfe0e4' : '#2d5160';
    cr.scale(k, k);
    cr.translate(EDGE, EDGE - 2);
    for (const [spread, alpha] of [[5, 0.1], [3, 0.14], [1, 0.2]]) {
        cr.save();
        cr.translate(0, spread);
        ticket(cr);
        rgb(cr, '#0a232d', alpha);
        cr.fill();
        cr.restore();
    }
    cr.save();
    ticket(cr);
    cr.clip();
    gradient(cr, 0, PASS_H, dark
        ? [[0, '#5d929f'], [0.34, '#2f6070'], [0.55, '#1f4654'], [0.56, '#1a3e4b'], [1, '#2d5b6a']]
        : [[0, '#ffffff'], [0.55, '#e9f1f2'], [0.56, '#d5e1e4'], [1, '#eef4f5']]);
    cr.paint();
    gradient(cr, 0, 42, dark
        ? [[0, '#2b6474'], [0.5, '#163846'], [0.52, '#12303f'], [1, '#1f4c5b']]
        : [[0, '#5aa6b3'], [0.5, '#2b7587'], [0.52, '#226172'], [1, '#3f8a9a']]);
    cr.rectangle(0, 0, PASS_W, 42);
    cr.fill();
    cr.restore();
    rgb(cr, dark ? '#8fb3bd' : '#7f9ba4');
    for (let y = NOTCH + 6; y < PASS_H - NOTCH - 6; y += 10) {
        cr.rectangle(STUB - 1, y, 2, 5);
        cr.fill();
    }

    const label = layoutFor(cr, TEXT, 16), value = layoutFor(cr, `${TEXT} Bold`, 19);
    const head = layoutFor(cr, TITLE, 18);
    head.set_width((STUB - 44) * Pango.SCALE);
    head.set_ellipsize(Pango.EllipsizeMode.END);
    rgb(cr, '#ffffff');
    write(cr, head, facts.city, 22, 21);
    write(cr, value, 'Tomorrow', STUB + 22, 21);

    rgb(cr, ink);
    const big = layoutFor(cr, TITLE, 46);
    const w = temperature(cr, big, layoutFor(cr, TEXT, 46), facts.temperature, 22, 82);
    write(cr, layoutFor(cr, `${TEXT} Bold`, 20), facts.sky, 22 + w + 18, 70);
    rgb(cr, soft);
    write(cr, label, facts.feels, 22 + w + 18, 95);

    let x = 22;
    for (const [name, text] of facts.fields) {
        rgb(cr, soft);
        const a = write(cr, label, name, x, 148);
        rgb(cr, ink);
        const b = write(cr, value, text, x, 172);
        x += Math.max(a, b, 50) + 34;
    }

    rgb(cr, ink);
    temperature(cr, layoutFor(cr, TITLE, 29), layoutFor(cr, TEXT, 29), facts.tomorrow, STUB + 22, 72);
    rgb(cr, soft);
    write(cr, label, 'Rain by hour', STUB + 22, 104);
    for (let i = 0; i < 12; i++) {
        const h = 2 + 68 * Math.min(1, facts.bars[i] ?? 0);
        rgb(cr, dark ? '#a9e2ec' : ink, facts.bars.length ? 1 : 0.25);
        cr.rectangle(STUB + 22 + i * 12, 192 - h, 8, h);
        cr.fill();
    }
}

// Michroma draws the degree sign like a letter o, so borrow a smaller one.
function temperature(cr, digits, sign, text, x, y) {
    const number = text.replace('°', '');
    const w = write(cr, digits, number, x, y);
    return w + (number === text ? 0 : write(cr, sign, '°', x + w + 2, y));
}

// The pale green screen shared by the pager and the focus timer

const PIXEL = 'VT323, Liberation Mono';
const INK = '#10291f';

// Pager. Positions are measured on the photo, which has a 12-pixel margin for its shadow.

const PAGER_W = 390, PAGER_H = 125, MARGIN = 12;
const LCD = [12.6, 30.5, 52, 45], LCD_LINE = 18;

export function pagerSize(k) {
    return [Math.round((PAGER_W + MARGIN * 2) * k), Math.round((PAGER_H + MARGIN * 2) * k)];
}

export function pagerParts(k) {
    const at = ([x, y, w, h]) => [MARGIN + x / 100 * PAGER_W, MARGIN + y / 100 * PAGER_H,
        w / 100 * PAGER_W, h / 100 * PAGER_H].map(v => Math.round(v * k));
    return {
        lcd: at(LCD), red: at([78.5, 17, 17, 31]), green: at([78.5, 49.5, 17, 31]),
        more: Math.round((PAGER_W - 20) * k),
    };
}

function pagerBody(cr, text) {
    const layout = layoutFor(cr, PIXEL, 21);
    layout.set_width(LCD[2] / 100 * PAGER_W * Pango.SCALE);
    layout.set_wrap(Pango.WrapMode.WORD_CHAR);
    layout.set_ellipsize(Pango.EllipsizeMode.END);
    layout.set_height(-2);
    layout.set_text(text.replace(/\s+/g, ' '), -1);
    // A fixed line height, so emoji and other scripts do not push the text down.
    const lines = new Pango.AttrList();
    lines.insert(Pango.attr_line_height_new_absolute(LCD_LINE * Pango.SCALE));
    layout.set_attributes(lines);
    return layout;
}

function pagerTitle(cr, facts) {
    const time = layoutFor(cr, PIXEL, 21);
    time.set_text(facts.time, -1);
    const title = layoutFor(cr, PIXEL, 21);
    title.set_ellipsize(Pango.EllipsizeMode.END);
    title.set_width((LCD[2] / 100 * PAGER_W - time.get_pixel_size()[0] - 10) * Pango.SCALE);
    title.set_text(facts.title, -1);
    return [time, title];
}

export function pagerFits(facts, k) {
    const surface = new Cairo.ImageSurface(Cairo.Format.A8, 1, 1);
    const cr = new Cairo.Context(surface);
    cr.scale(k, k);
    const fits = !pagerBody(cr, facts.body).is_ellipsized() && !pagerTitle(cr, facts)[1].is_ellipsized();
    cr.$dispose();
    return fits;
}

export function pager(cr, facts, k) {
    cr.scale(k, k);
    const w = LCD[2] / 100 * PAGER_W;
    rgb(cr, INK);
    const [time, title] = pagerTitle(cr, facts);
    write(cr, time, facts.time, w, 9, 1);
    write(cr, title, facts.title, 0, 9);
    cr.moveTo(0, LCD_LINE);
    PangoCairo.show_layout(cr, pagerBody(cr, facts.body));
}

// Focus timer

const TIMER_W = 330, TIMER_H = 256, GLASS = [16, 46, 298, 146];
const KEYS = [16, 204, 94, 38, 8]; // x, y, width, height, gap
const LIT = {
    0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc',
    5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg',
};
const across = (x, y) => [[x, y], [x + 5, y - 5], [x + 33, y - 5], [x + 38, y], [x + 33, y + 5], [x + 5, y + 5]];
const down = (x, y) => [[x, y], [x + 5, y + 5], [x + 5, y + 31], [x, y + 36], [x - 5, y + 31], [x - 5, y + 5]];
const SEGMENT = {
    a: across(6, 6), b: down(45, 8), c: down(45, 48), d: across(6, 86),
    e: down(5, 48), f: down(5, 8), g: across(6, 46),
};
const LEAN = 0.0875;

export function timerSize(k) {
    return [Math.ceil(TIMER_W * k), Math.ceil(TIMER_H * k)];
}

export function timerButtons(k) {
    const [x, y, w, h, gap] = KEYS;
    return [0, 1, 2].map(i => [x + i * (w + gap), y, w, h].map(v => Math.round(v * k)));
}

export function timer(cr, {mode, done, seconds, held}, k, dark) {
    cr.scale(k, k);
    gradient(cr, 0, TIMER_H, dark
        ? DARK_BODY
        : [[0, '#ffffff'], [0.3, '#d5e1e4'], [0.52, '#a9bec5'], [1, '#dfe9eb']]);
    rounded(cr, 0.5, 0.5, TIMER_W - 1, TIMER_H - 1, 16);
    cr.fillPreserve();
    cr.setLineWidth(1);
    rgb(cr, dark ? '#0f2a35' : '#6d8993');
    cr.stroke();
    rgb(cr, '#ffffff', dark ? 0.45 : 0.9);
    rounded(cr, 1.5, 1.5, TIMER_W - 3, TIMER_H - 3, 15);
    cr.stroke();
    rgb(cr, dark ? '#f2f8f9' : '#12303f');
    write(cr, layoutFor(cr, TITLE, 16), 'Timer', 17, 25);
    if (held)
        write(cr, layoutFor(cr, TEXT, 14), `${held} message${held === 1 ? '' : 's'} held`, TIMER_W - 18, 25, 1);

    const [x, y, w, h] = GLASS;
    gradient(cr, y, y + h, [[0, '#8fae9c'], [0.06, '#a6c3af'], [0.25, '#b0cdba'], [1, '#b6d1bf']]);
    rounded(cr, x + 0.5, y + 0.5, w - 1, h - 1, 9);
    cr.fillPreserve();
    rgb(cr, '#2b4a48');
    cr.stroke();

    const small = layoutFor(cr, PIXEL, 19);
    let at = x + 14;
    ['Focus', 'Break', 'Long break'].forEach((name, i) => {
        rgb(cr, INK, i === mode ? 1 : 0.17);
        at += write(cr, small, name, at, y + 19) + 20;
    });
    for (let i = 0; i < 4; i++) {
        rgb(cr, INK, i < done ? 1 : 0.17);
        cr.rectangle(x + w - 14 - (4 - i) * 16 + 5, y + 14, 11, 11);
        cr.fill();
    }

    const minutes = Math.floor(seconds / 60);
    const digits = [Math.floor(minutes / 10) % 10, minutes % 10, Math.floor(seconds % 60 / 10), seconds % 60 % 10];
    const point = (px, py) => [x + 28 + px - py * LEAN, y + 38 + py];
    digits.forEach((digit, i) => {
        for (const [name, corners] of Object.entries(SEGMENT)) {
            rgb(cr, INK, LIT[digit].includes(name) ? 1 : 0.07);
            cr.newPath();
            for (const [px, py] of corners)
                cr.lineTo(...point(px + [0, 60, 144, 204][i], py));
            cr.closePath();
            cr.fill();
        }
    });
    rgb(cr, INK);
    for (const py of [30, 62]) {
        cr.newPath();
        cr.arc(...point(124, py), 5.5, 0, Math.PI * 2);
        cr.fill();
    }
}

// Flip phone. Positions are measured on the photo, which has a margin for its shadow.

const PHONE_W = 233;
export const PHONE_H = 700, PHONE_MARGIN = 24;
const SCREEN = [13.4, 6.7, 74.4, 32.3], HEADER = 21, FOOTER = 25;

export function phoneSize(k) {
    return [Math.round((PHONE_W + PHONE_MARGIN * 2) * k), Math.round((PHONE_H + PHONE_MARGIN * 2) * k)];
}

// The pictures the flip is made of: name, box, and where its hinge sits in it.
export function phonePieces(k) {
    const [w, h] = phoneSize(k), unit = h / 1000;
    const cut = Math.round(417 * unit), hinge = 444;
    return [
        ['whole', [0, 0, w, h], 0.5],
        ['base', [0, cut, w, h - cut], 0],
        ['top', [0, 0, w, cut], hinge / 417],
        ['lid', [38, 417, 300, 443].map(v => Math.round(v * unit)), (hinge - 417) / 443],
    ];
}

function phoneCells() {
    const w = SCREEN[2] / 100 * PHONE_W / 3, h = (SCREEN[3] / 100 * PHONE_H - HEADER - FOOTER) / 3;
    return Array.from({length: 9}, (_, i) => [i % 3 * w, HEADER + Math.floor(i / 3) * h, w, h]);
}

export function phoneParts(k) {
    const at = ([x, y, w, h]) => [PHONE_MARGIN + x / 100 * PHONE_W, PHONE_MARGIN + y / 100 * PHONE_H,
        w / 100 * PHONE_W, h / 100 * PHONE_H].map(v => Math.round(v * k));
    const screen = at(SCREEN);
    return {
        screen, icon: Math.round(34 * k),
        list: [screen[0], screen[1] + Math.round(HEADER * k), screen[2], screen[3] - Math.round(HEADER * k) - Math.round(FOOTER * k)],
        cells: phoneCells().map(([x, y, w, h]) =>
            [screen[0] + x * k + 4 * k, screen[1] + y * k + 3 * k, w * k - 4 * k, h * k - 3 * k].map(Math.round)),
        keys: Array.from({length: 9}, (_, i) =>
            at([[15.5, 37.5, 64][i % 3], [65.4, 69.6, 73.8][Math.floor(i / 3)], [20, 25, 20.5][i % 3], 4.1])),
    };
}

export function phoneScreen(cr, {time, day, name, at, filled, apps = true}, k) {
    cr.scale(k, k);
    const w = SCREEN[2] / 100 * PHONE_W, h = SCREEN[3] / 100 * PHONE_H;
    rounded(cr, 0, 0, w, h, 8);
    cr.clip();
    gradient(cr, HEADER, h - FOOTER, [[0, '#9fd2dc'], [0.48, '#4f93a2'], [0.52, '#2f7183'], [1, '#7dbcc9']]);
    cr.paint();
    rgb(cr, '#12303f', 0.85);
    cr.rectangle(0, 0, w, HEADER);
    cr.fill();
    const small = layoutFor(cr, `${TEXT} Bold`, 13);
    rgb(cr, '#f2f8f9');
    write(cr, small, time, 8, HEADER / 2);
    write(cr, small, day, w - 8, HEADER / 2, 1);
    (apps ? phoneCells() : []).forEach(([x, y, cw, ch], i) => {
        if (i === at && filled[i]) {
            rounded(cr, x + 2, y + 2, cw - 4, ch - 4, 6);
            rgb(cr, '#ffffff', 0.36);
            cr.fillPreserve();
            cr.setLineWidth(1);
            rgb(cr, '#ffffff');
            cr.stroke();
        }
        rgb(cr, '#0a232d', 0.6);
        write(cr, small, `${i + 1}`, x + 5, y + 11);
        rgb(cr, '#ffffff', filled[i] ? 1 : 0.5);
        write(cr, small, `${i + 1}`, x + 5, y + 10);
    });
    gradient(cr, h - FOOTER, h, [[0, '#ffffff'], [0.5, '#c4d4d9'], [0.52, '#b4c8ce'], [1, '#e6eff1']]);
    cr.rectangle(0, h - FOOTER, w, FOOTER);
    cr.fill();
    rgb(cr, '#12303f');
    const label = layoutFor(cr, `${TEXT} Bold`, 14);
    label.set_ellipsize(Pango.EllipsizeMode.END);
    label.set_width((w - 16) * Pango.SCALE);
    label.set_alignment(Pango.Alignment.CENTER);
    label.set_text(name, -1);
    cr.moveTo(8, Math.round(h - FOOTER / 2 - label.get_pixel_size()[1] / 2));
    PangoCairo.show_layout(cr, label);
}

// Light falling on a glossy surface

export function shine(cr, w, h) {
    const g = new Cairo.LinearGradient(0, 0, w * 0.86, h * 0.5);
    for (const [at, alpha] of [[0, 0.42], [0.14, 0.38], [0.27, 0.1], [0.275, 0], [0.6, 0], [0.605, 0.14], [0.7, 0.1], [0.705, 0]])
        g.addColorStopRGBA(at, 1, 1, 1, alpha);
    cr.setSource(g);
    cr.paint();
}

// The tab that opens the sticky notes

export function notesTabSize(k) {
    return [Math.round(24 * k), Math.round(104 * k)];
}

export function notesTab(cr, k, dark, hover) {
    cr.scale(k, k);
    const [w, h] = [24, 104];
    const g = new Cairo.LinearGradient(0, 0, w, 0);
    const stops = dark ? [[0, 0x6fa5b2], [0.48, 0x2f6070], [0.52, 0x1a3e4b], [1, 0x37697a]]
        : [[0, 0xffffff], [0.48, 0xdde8eb], [0.52, 0xb4c8ce], [1, 0xedf3f4]];
    for (const [at, n] of stops)
        g.addColorStopRGBA(at, (n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, 1);
    rounded(cr, 0.5, 0.5, w + 12, h - 1, 10); // the right side runs off the screen
    cr.setSource(g);
    cr.fillPreserve();
    if (hover) {
        rgb(cr, '#ffffff', 0.18);
        cr.fillPreserve();
    }
    cr.setLineWidth(1);
    rgb(cr, dark ? '#0f2a35' : '#6d8993');
    cr.stroke();
    cr.translate(w / 2, h / 2);
    cr.rotate(Math.PI / 2);
    rgb(cr, dark ? '#f2f8f9' : '#12303f');
    write(cr, layoutFor(cr, TITLE, 13), 'Notes', 0, 0, 0.5);
}
