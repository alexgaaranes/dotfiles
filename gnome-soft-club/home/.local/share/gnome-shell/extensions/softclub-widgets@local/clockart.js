// Two drawn clock faces, both based on the Michroma font (OFL).
import Cairo from 'cairo';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';

const FONT = 'Michroma';

function layoutFor(context, text, size) {
    const layout = Pango.Layout.new(context);
    const font = Pango.FontDescription.from_string(FONT);
    font.set_absolute_size(size * Pango.SCALE);
    layout.set_font_description(font);
    layout.set_text(text, -1);
    return layout;
}

// Tight size of the drawn time, with room for its outline.
export function measure(text, size) {
    const context = PangoCairo.FontMap.get_default().create_context();
    const [ink] = layoutFor(context, text, size).get_pixel_extents();
    return [ink.width + 6, ink.height + 6];
}

// Chrome lettering: light sky, a hard horizon, then a glow from below.
export function drawChrome(cr, text, size, dark) {
    const layout = layoutFor(PangoCairo.create_context(cr), text, size);
    const [ink] = layout.get_pixel_extents();
    cr.translate(3 - ink.x, 3 - ink.y);
    PangoCairo.layout_path(cr, layout);

    cr.setLineJoin(Cairo.LineJoin.ROUND);
    cr.setLineWidth(3);
    if (dark)
        cr.setSourceRGBA(0.03, 0.1, 0.13, 0.9);
    else
        cr.setSourceRGBA(0.07, 0.22, 0.28, 1);
    cr.strokePreserve();

    const fill = new Cairo.LinearGradient(0, ink.y, 0, ink.y + ink.height);
    for (const [at, r, g, b] of [
        [0, 0.98, 1, 1], [0.42, 0.62, 0.79, 0.84], [0.5, 0.88, 0.95, 0.96],
        [0.52, 0.13, 0.38, 0.45], [0.8, 0.45, 0.72, 0.78], [1, 0.95, 0.99, 1],
    ])
        fill.addColorStopRGBA(at, r, g, b, 1);
    cr.setSource(fill);
    cr.fill();
}

// Each character was sampled from the font once; nothing is computed here.
const GLYPHS = {
    "0": [
        " :;+++++++++;: ",
        ":x;..      .;x:",
        "++           +x",
        "X+           +X",
        "X+           +X",
        "Xx           xX",
        "XX           XX",
        ";#x:.     .:x#;",
        " ;XXX#####XXX; "
    ],
    "1": [
        ".:;+.  ",
        ";;:;.  ",
        "   +:  ",
        "   +:  ",
        "   +:  ",
        "   x:  ",
        "   x:  ",
        "   x;  ",
        "X##@##X"
    ],
    "2": [
        ".;+++++++++++;.",
        "++:..      .:++",
        ";:           +x",
        "            .xx",
        " ;++++++++++x+:",
        "xX;:........   ",
        "#x             ",
        "@X             ",
        "@@XXXXXXXXXXXX;"
    ],
    "3": [
        ".;+++++++++++;.",
        "++..       .:++",
        "::           +x",
        "      ......:x+",
        "      +++++xXx.",
        "            .Xx",
        "x;           x#",
        "X#;..     ..;#X",
        ".xXX#######XXx."
    ],
    "4": [
        "         :++;  ",
        "       .;;.++  ",
        "     .;+:  ++  ",
        "   .;+;    +x  ",
        "  ;x;.     xx  ",
        ":xx:       xx  ",
        "XXxxxxxxxxx##xx",
        "..:::::::::XX:.",
        "           XX  "
    ],
    "5": [
        ";+++++++++++++:",
        "++.            ",
        "+x.            ",
        "xx;+++++++++;: ",
        ";+;::......:;Xx",
        "             x#",
        "x+           x#",
        "X#;..     ..;#X",
        ".xX#########Xx."
    ],
    "6": [
        ".;+++++++++++; ",
        "++:.       .:x;",
        "x+           ::",
        "X+ .........   ",
        "XX++++++++++x+:",
        "#X.         .XX",
        "#x           x#",
        "X#;..     ..;#X",
        ".xXX#######XXx."
    ],
    "7": [
        "+++++++++++++++",
        "           .;x;",
        "          .+x: ",
        "         :xx.  ",
        "        ;X+    ",
        "       +X;     ",
        "     :XX:      ",
        "    ;#X.       ",
        "   +@x         "
    ],
    "8": [
        ".;+++++++++++;.",
        "++..       .:++",
        "x+           +x",
        "+x:.........:x+",
        ":xXx+++++++xXx.",
        "XX.         .Xx",
        "#x           x#",
        "X#;..     ..;#X",
        ".xXX#######XXx."
    ],
    "9": [
        ".;+++++++++++;.",
        "++:.       .:++",
        "x+           +x",
        "xx.         .xX",
        ":+x++++++++++XX",
        "   ......... x#",
        ";;           x#",
        "x#;..     ..;#X",
        ".xXX#######XXx."
    ],
    ":": [
        "+++",
        "xxx",
        ":::",
        "   ",
        "   ",
        "   ",
        ":::",
        "###",
        "@@@"
    ]
};

export function ascii(text) {
    const glyphs = [...text].map(c => GLYPHS[c]).filter(Boolean);
    return GLYPHS['0'].map((_, row) => glyphs.map(g => g[row]).join('  ')).join('\n');
}
