#!/usr/bin/python3
"""Soft Club digicam: a small early-2000s digital camera for the webcam.

The webcam and the microphone are only open while they are needed:
  webcam      live view only (Camera.start / Camera.stop)
  microphone  while a movie is recording (Recorder)
Settings: ~/.config/softclub-digicam/settings.json    Photos: ~/Pictures/Digicam
"""
import json, os, re, signal, struct, sys, threading, time
import gi
gi.require_version('Gtk', '4.0'); gi.require_version('Gst', '1.0'); gi.require_version('GstApp', '1.0')
gi.require_version('PangoCairo', '1.0'); gi.require_version('GdkPixbuf', '2.0')
from gi.repository import Gtk, Gdk, Gst, GstApp, Gio, GLib, GObject, Graphene, Pango, PangoCairo, GdkPixbuf  # noqa: E402,F401
import cairo  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
APP_ID = 'local.softclub.Digicam'
PHOTOS = os.environ.get('DIGICAM_DIR') or os.path.join(
    GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) or os.path.expanduser('~/Pictures'), 'Digicam')
CONF = os.environ.get('DIGICAM_CONF') or os.path.join(GLib.get_user_config_dir(), 'softclub-digicam', 'settings.json')
FAKE = os.environ.get('DIGICAM_FAKE')            # a JPEG used in place of the webcam and microphone, for tests
FPS, W, H = 15, 960, 720                         # frames a second, photo size
IDLE = int(os.environ.get('DIGICAM_IDLE', 120))  # seconds without a button press
LONGEST = 600                                    # seconds in one movie

MODES = ['Auto', 'Portrait', 'Night', 'Vivid', 'Cool', 'Black & white', 'Sepia', 'Movie']
COLORS = ['Normal', 'Black & white', 'Sepia', 'Cool', 'Vivid']
FLASH, TIMER, EVS = ['Auto', 'On', 'Off'], [0, 2, 10], [0, 1, 2, -2, -1]
ON = ['On', 'Off']
MENU = [('Quality', 'quality', ['Fine', 'Standard', 'Low']), ('Date stamp', 'stamp', ON), ('Mirror', 'mirror', ['Off', 'On']),
        ('Movie color', 'color', COLORS), ('Movie sound', 'sound', ON), ('Beeps', 'beeps', ON),
        ('Screen info', 'info', ON), ('Finish', 'finish', ['Silver', 'Dark']), ('Size', 'size', ['Large', 'Small'])]
DEFAULTS = dict(mode=0, flash=0, timer=0, ev=0, quality=0, stamp=0, mirror=0, color=0, sound=0, beeps=0, info=0, finish=0, size=0, last=0)

# The early digital look, done on the graphics chip: hard contrast, clipped whites, cool shadows, grain.
SHADER = '''
#ifdef GL_ES
precision highp float;
#endif
varying vec2 v_texcoord;
uniform sampler2D tex;
uniform float time, zoom, mirror, gain, sat, grain, look;
float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + fract(time) * 43.0) * 43758.5453) - 0.5; }
void main() {
  vec2 uv = (v_texcoord - 0.5) / zoom + 0.5;
  if (mirror > 0.5) uv.x = 1.0 - uv.x;
  vec3 c = texture2D(tex, uv).rgb * gain;
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  c = clamp(l + (c - l) * sat, 0.0, 1.0);
  c = (c * c * (3.0 - 2.0 * c) * 0.55 + c * 0.45) * 1.05 - 0.012;
  float dark = clamp((0.35 - l) / 0.35, 0.0, 1.0);
  c += vec3(0.016, 0.0, 0.05) * dark;
  vec2 px = floor(v_texcoord * vec2(640.0, 480.0));
  vec2 bl = floor(px / 4.0);
  float a = grain * (1.1 + 0.9 * dark);
  c += rnd(px) * a + vec3(rnd(bl + 3.0) * 1.2, 0.0, rnd(bl + 9.0) * 1.4) * grain;
  l = dot(c, vec3(0.3, 0.59, 0.11));
  if (look > 3.5) c = vec3(l * 1.08 + 0.055, l * 0.93 + 0.02, l * 0.7);
  else if (look > 2.5) c = vec3(l);
  else if (look > 1.5) c += vec3(-0.08, 0.016, 0.094);
  else if (look > 0.5) c += vec3(0.035, 0.012, -0.02);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
'''
#        gain  saturation grain look
LOOKS = {'Auto': (1, 1.18, .032, 0), 'Normal': (1, 1.18, .032, 0), 'Portrait': (1, 1.02, .026, 1), 'Night': (1.55, 1.1, .066, 0),
         'Vivid': (1, 1.65, .032, 0), 'Cool': (1, 1.18, .032, 2), 'Black & white': (1, 1, .04, 3), 'Sepia': (1, 1, .036, 4)}


def log(*a):
    print('digicam:', *a, file=sys.stderr, flush=True)


class Camera(GObject.Object):
    """The webcam, the look and the live picture."""
    __gsignals__ = {'error': (GObject.SignalFlags.RUN_LAST, None, (str,)), 'live': (GObject.SignalFlags.RUN_LAST, None, ())}

    def __init__(self):
        super().__init__()
        self.pipe = self.paintable = self.taker = self.filmer = None
        self.is_live = False
        self.watch = 0

    def source(self):
        if FAKE:
            return (f'filesrc location="{FAKE}" ! jpegdec ! videoconvert ! videoscale ! video/x-raw,width=1280,height=720 '
                    '! imagefreeze is-live=true ! video/x-raw,framerate=30/1 ! jpegenc')
        return 'pipewiresrc name=src do-timestamp=true ! image/jpeg,width=1280,height=720'

    def start(self):
        if self.pipe:
            return
        self.is_live = False
        # The view gets its own small copy of each picture. Sharing the original with the window
        # scrambled every second frame read back for movies (seen with GStreamer 1.28 on Intel graphics).
        try:
            self.pipe = Gst.parse_launch(
                f'{self.source()} ! videorate drop-only=true ! image/jpeg,framerate={FPS}/1 '
                '! queue max-size-buffers=2 leaky=downstream ! jpegdec ! videocrop left=160 right=160 '
                '! glupload ! glcolorconvert ! glshader name=fx ! tee name=t '
                't. ! queue max-size-buffers=1 leaky=downstream ! glcolorscale ! video/x-raw(memory:GLMemory),width=640,height=480 ! glsinkbin name=show '
                't. ! queue max-size-buffers=1 leaky=downstream ! valve name=tap drop=true ! gldownload ! videoconvert '
                f'! video/x-raw,format=BGRx,width={W},height={H} ! appsink name=grab emit-signals=true max-buffers=2 drop=true sync=false async=false '
                't. ! queue max-size-buffers=2 leaky=downstream ! valve name=mtap drop=true ! glcolorscale ! video/x-raw(memory:GLMemory),width=640,height=480 '
                '! glcolorconvert ! video/x-raw(memory:GLMemory),format=I420 ! gldownload ! video/x-raw,format=I420 '
                '! appsink name=movie emit-signals=true max-buffers=4 drop=true sync=false async=false')
        except GLib.Error as e:
            self.pipe = None
            self.emit('error', 'Camera error'); log(e.message)
            return
        if not FAKE:
            self.pipe.get_by_name('src').set_property('stream-properties', Gst.Structure.new_from_string(
                'props,media.type=Video,media.category=Capture,media.role=Camera'))
        sink = Gst.ElementFactory.make('gtk4paintablesink')
        self.pipe.get_by_name('show').set_property('sink', sink)
        self.paintable = sink.get_property('paintable')
        self.fx, self.tap = self.pipe.get_by_name('fx'), self.pipe.get_by_name('tap')
        self.fx.set_property('fragment', SHADER)
        self.apply()
        self.pipe.get_by_name('grab').connect('new-sample', self.on_sample)
        self.mtap, self.filmer = self.pipe.get_by_name('mtap'), None
        self.pipe.get_by_name('movie').connect('new-sample', self.on_film)
        pad = self.fx.get_static_pad('src')
        pad.add_probe(Gst.PadProbeType.BUFFER, self.first)
        bus = self.pipe.get_bus(); bus.add_signal_watch(); bus.connect('message::error', self.on_error)
        self.pipe.set_state(Gst.State.PLAYING)
        self.watch = GLib.timeout_add_seconds(6, self.too_slow)

    def first(self, pad, info):
        GLib.idle_add(self.now_live, self.pipe)
        return Gst.PadProbeReturn.REMOVE

    def now_live(self, pipe):
        if pipe is self.pipe and pipe:
            self.is_live = True
            self.unwatch()
            self.emit('live')
        return False

    def unwatch(self):
        if self.watch:
            GLib.source_remove(self.watch)
            self.watch = 0

    def too_slow(self):
        self.watch = 0
        self.stop()
        self.emit('error', 'Camera in use or missing')
        return False

    def on_error(self, bus, msg):
        err, dbg = msg.parse_error()
        log(err.message, dbg)
        self.stop()
        self.emit('error', 'Camera in use or missing')

    def stop(self):
        self.unwatch()
        self.is_live = False
        self.taker = self.filmer = None
        if self.pipe:
            p, self.pipe = self.pipe, None
            p.get_bus().remove_signal_watch()
            p.set_state(Gst.State.NULL)
        self.paintable = None

    look = dict(name='Auto', ev=0, zoom=1.0, mirror=False)

    def apply(self, **kw):
        self.look = {**self.look, **kw}
        if self.pipe:
            g, s, n, k = LOOKS[self.look['name']]
            g *= 2 ** (self.look['ev'] * .45)
            u = Gst.Structure.new_from_string('u,' + ','.join(f'{a}=(float){float(b):.4f}' for a, b in dict(
                zoom=self.look['zoom'], mirror=self.look['mirror'], gain=g, sat=s, grain=n, look=k).items()))
            self.fx.set_property('uniforms', u)

    def take(self, fn):
        """Send frames to fn(buffer bytes, first?) on a worker thread until it returns False. None closes it."""
        self.taker = fn
        self.tap.set_property('drop', fn is None)

    def on_sample(self, sink):
        s = sink.emit('pull-sample')
        fn = self.taker
        if s and fn and fn(s) is False and self.taker is fn:
            self.taker = None
            self.tap.set_property('drop', True)
        return Gst.FlowReturn.OK

    def film(self, fn):
        """Send small movie frames, already converted on the graphics chip, to fn. None closes it."""
        self.filmer = fn
        self.mtap.set_property('drop', fn is None)

    def on_film(self, sink):
        s, fn = sink.emit('pull-sample'), self.filmer
        if s and fn:
            fn(s)
        return Gst.FlowReturn.OK


def frame_bytes(sample):
    ok, m = sample.get_buffer().map(Gst.MapFlags.READ)
    try:
        return bytes(m.data)
    finally:
        sample.get_buffer().unmap(m)


class Recorder:
    """One movie. The microphone opens here and closes when the movie ends."""

    def __init__(self, path, sound, stamp, done):
        self.path, self.part, self.done = path, path + '.part', done
        self.ending = self.ended = False
        text = (f'! textoverlay text="{stamp}" font-desc="VT323 24" color=0xffff9a3c outline-color=0x80ff4a00 '
                'draw-shadow=false valignment=bottom halignment=right xpad=26 ypad=18 ' if stamp else '')
        mic = 'audiotestsrc is-live=true freq=330 volume=0.1' if FAKE else 'pulsesrc client-name="Soft Club digicam"'
        audio = f'{mic} ! queue max-size-time=0 ! audioconvert ! audioresample ! audio/x-raw,rate=44100,channels=1 ! fdkaacenc bitrate=96000 ! aacparse ! queue max-size-time=0 ! m. ' if sound else ''
        self.pipe = Gst.parse_launch(
            f'appsrc name=v is-live=true do-timestamp=true format=time max-buffers=8 leaky-type=downstream caps=video/x-raw,format=I420,width=640,height=480,framerate={FPS}/1 '
            f'! queue max-size-buffers=8 {text}'
            f'! x264enc tune=zerolatency speed-preset=superfast bitrate=2500 key-int-max={FPS * 2} ! video/x-h264,profile=constrained-baseline ! h264parse '
            f'! queue max-size-time=0 ! m. {audio} mp4mux name=m ! filesink name=f')
        self.pipe.get_by_name('f').set_property('location', self.part)
        self.src = self.pipe.get_by_name('v')
        bus = self.pipe.get_bus(); bus.add_signal_watch()
        bus.connect('message::eos', lambda *a: self.finish(True))
        bus.connect('message::error', self.on_error)
        self.pipe.set_state(Gst.State.PLAYING)

    def push(self, sample):
        if self.ending:
            return False
        self.src.push_buffer(Gst.Buffer.new_wrapped(frame_bytes(sample)))
        return True

    def on_error(self, bus, msg):
        log('movie:', *msg.parse_error())
        self.finish(False)

    def stop(self):
        if not self.ending:
            self.ending = True
            self.pipe.send_event(Gst.Event.new_eos())
            self.guard = GLib.timeout_add_seconds(5, self.late)

    def late(self):
        self.guard = 0
        self.finish(False)
        return False

    guard = 0

    def finish(self, ok):
        if self.ended:
            return
        self.ended = self.ending = True
        if self.guard:
            GLib.source_remove(self.guard)
        self.pipe.get_bus().remove_signal_watch()
        self.pipe.set_state(Gst.State.NULL)
        if ok:
            os.rename(self.part, self.path)
        elif os.path.exists(self.part):
            os.remove(self.part)
        self.done(ok)


def exif(when):
    """A minimal EXIF block: maker, model and the time the photo was taken."""
    def ifd(entries, base):
        head, data = struct.pack('<H', len(entries)), b''
        off = base + 2 + 12 * len(entries) + 4
        for tag, typ, val in entries:
            if typ == 4:
                head += struct.pack('<HHII', tag, 4, 1, val)
            else:
                val += b'\0'
                head += struct.pack('<HHI', tag, 2, len(val))
                head += val.ljust(4, b'\0') if len(val) <= 4 else struct.pack('<I', off + len(data))
                if len(val) > 4:
                    data += val + b'\0' * (len(val) % 2)
        return head + b'\0\0\0\0' + data
    t = time.strftime('%Y:%m:%d %H:%M:%S', when).encode()
    top = lambda p: [(0x10f, 2, b'Soft Club'), (0x110, 2, b'Digicam'), (0x132, 2, t), (0x8769, 4, p)]
    first = ifd(top(0), 8)
    body = b'Exif\0\0II*\0\x08\0\0\0' + ifd(top(8 + len(first)), 8) + ifd([(0x9003, 2, t), (0x9004, 2, t)], 8 + len(first))
    return b'\xff\xe1' + struct.pack('>H', len(body) + 2) + body


def stamp_text(when):
    return f"'{when.tm_year % 100:02d} {when.tm_mon:2d} {when.tm_mday:2d}"


def text(cr, s, x, y, size, color=(.96, .98, .91), align=0, shadow=True, weight=False):
    lay = PangoCairo.create_layout(cr)
    f = Pango.FontDescription('VT323'); f.set_absolute_size(size * Pango.SCALE); lay.set_font_description(f)
    lay.set_text(s, -1)
    w, h = lay.get_pixel_size()
    x -= w * align
    if shadow:
        for dx, dy in ((1, 1), (-1, 0), (0, -1)):
            cr.set_source_rgba(0, 0, 0, .65); cr.move_to(x + dx, y + dy); PangoCairo.show_layout(cr, lay)
    cr.set_source_rgb(*color); cr.move_to(x, y); PangoCairo.show_layout(cr, lay)
    return w, h


def save_photo(data, path, quality, stamp):
    """Runs on a worker thread. Softens, stamps and writes one JPEG."""
    when = time.localtime()
    s = cairo.ImageSurface.create_for_data(bytearray(data), cairo.FORMAT_RGB24, W, H, W * 4)
    k = [1, .75, .5][quality]
    if k < 1:
        small = cairo.ImageSurface(cairo.FORMAT_RGB24, int(W * k), int(H * k)); c = cairo.Context(small)
        c.scale(k, k); c.set_source_surface(s); c.paint()
        s = cairo.ImageSurface(cairo.FORMAT_RGB24, W, H); c = cairo.Context(s)
        c.scale(1 / k, 1 / k); c.set_source_surface(small); c.paint()
    if stamp:
        c = cairo.Context(s)
        for dx in (-1.5, 1.5):
            c.push_group(); text(c, stamp_text(when), W * .955 + dx, H * .885, 58, (1, .29, 0), 1, False); c.pop_group_to_source(); c.paint_with_alpha(.35)
        text(c, stamp_text(when), W * .955, H * .885, 58, (1, .62, .26), 1, False)
    s.flush()
    ok, jpg = Gdk.pixbuf_get_from_surface(s, 0, 0, W, H).save_to_bufferv('jpeg', ['quality'], [str([88, 50, 22][quality])])
    with open(path + '.part', 'wb') as f:
        f.write(jpg[:2] + exif(when) + jpg[2:])
    os.rename(path + '.part', path)


class Pic(Gtk.Widget):
    """Draws a paintable at a fixed size."""

    def __init__(self, w, h):
        super().__init__()
        self.w, self.h, self.p, self.sig = w, h, None, 0
        self.set_size_request(w, h)

    def show(self, p):
        if self.p and self.sig:
            self.p.disconnect(self.sig)
        self.p = p
        self.sig = p.connect('invalidate-contents', lambda *_: self.queue_draw()) if p else 0
        self.queue_draw()

    def do_measure(self, o, n):
        v = self.w if o == Gtk.Orientation.HORIZONTAL else self.h
        return v, v, -1, -1

    def do_snapshot(self, snap):
        if self.p:
            self.p.snapshot(snap, self.w, self.h)


# Buttons: id, centre x, centre y, width, height (in the photo's pixels), name
KEYS = [('shutter', 1015, 80, 130, 112, 'Shutter'), ('wide', 906, 108, 66, 104, 'Zoom out'), ('tele', 1125, 95, 68, 104, 'Zoom in'),
        ('power', 804, 97, 88, 84, 'Power'), ('play', 957, 289, 138, 88, 'Playback'), ('dial', 1268, 345, 232, 232, 'Mode dial'),
        ('info', 1164, 530, 138, 74, 'Screen info'), ('menu', 1164, 648, 138, 74, 'Menu'), ('up', 1256, 732, 86, 78, 'Flash'),
        ('right', 1355, 819, 78, 84, 'Close-up'), ('down', 1259, 909, 86, 78, 'Self-timer'), ('left', 1167, 819, 78, 84, 'Brightness'),
        ('ok', 1261, 819, 100, 100, 'OK'), ('bin', 1164, 975, 138, 74, 'Delete')]
PAD, PW, PH = 40, 1526, 1170
CSS = '''
window.digicam { background: none; box-shadow: none; }
button.k { background: none; border: 2px solid transparent; box-shadow: none; outline: none; padding: 0; min-width: 0; min-height: 0; border-radius: 999px; }
button.k:hover { background: alpha(white, .16); border-color: alpha(#d9541e, .85); }
button.k:active { background: alpha(#0a232d, .35); }
button.k:focus-visible { border-color: #d9541e; }
button.x { background: alpha(#0a232d, .75); color: white; font: 700 15px sans-serif; opacity: 0; }
.body:hover button.x, button.x:focus-visible { opacity: 1; }
.lamp { border-radius: 99px; background: #ff6a2b; box-shadow: 0 0 9px 3px #ff7a3c; }
.glass { background: #05090b; border-radius: 13px; }
window.flash { background: white; }
'''
PRESS = {'space': 'shutter', 'Return': 'ok', 'KP_Enter': 'ok', 'Up': 'up', 'Down': 'down', 'Left': 'left', 'Right': 'right', 'plus': 'tele',
         'equal': 'tele', 'minus': 'wide', 'm': 'menu', 'p': 'play', 'd': 'dial', 'i': 'info', 'Delete': 'bin'}


class Digicam(Gtk.ApplicationWindow):
    def __init__(self, app):
        super().__init__(application=app, title='Digicam', decorated=False, resizable=False)
        self.add_css_class('digicam')
        self.s = dict(DEFAULTS)
        try:
            with open(CONF) as f:
                self.s.update({k: int(v) for k, v in json.load(f).items() if k in DEFAULTS})
        except (OSError, ValueError, AttributeError, TypeError):
            pass
        for k, n in dict(mode=len(MODES), flash=3, timer=3, **{m[1]: len(m[2]) for m in MENU}).items():
            self.s[k] = self.s[k] if 0 <= self.s[k] < n else 0
        if self.s['ev'] not in EVS:
            self.s['ev'] = 0
        self.on, self.view, self.zoom, self.close_up = True, 'live', 1.0, False
        self.row = self.i = self.count = self.sec = 0
        self.busy = self.away = False
        self.msg = self.err = ''
        self.items, self.rec, self.player, self.flash_win = [], None, None, None
        self.msg_id = self.tick_id = self.idle_id = self.review_id = 0
        self.cam = Camera()
        self.cam.connect('live', lambda *_: self.on_live())
        self.cam.connect('error', self.on_cam_error)
        self.build()
        keys = Gtk.EventControllerKey(propagation_phase=Gtk.PropagationPhase.CAPTURE)
        keys.connect('key-pressed', self.on_key); self.add_controller(keys)
        self.connect('close-request', self.on_close)
        self.connect('notify::suspended', lambda *_: self.set_away(self.props.suspended))
        self.lock = Gio.bus_get_sync(Gio.BusType.SESSION).signal_subscribe(
            None, 'org.gnome.ScreenSaver', 'ActiveChanged', None, None, 0, lambda *a: self.set_away(a[5].unpack()[0]))
        self.live()

    # ---- drawing
    def build(self):
        k = self.k = (800 if self.s['size'] == 0 else 560) / 1446
        px = lambda v: round(v * k)
        fixed = Gtk.Fixed(); fixed.add_css_class('body')
        body = Pic(px(PW), px(PH))
        body.show(Gdk.Texture.new_from_filename(f"{HERE}/body-{['silver', 'dark'][self.s['finish']]}.png"))
        fixed.put(body, 0, 0)
        at = lambda w, x, y: fixed.put(w, px(PAD + x), px(PAD + y))
        glass = Gtk.Box(); glass.add_css_class('glass'); glass.set_size_request(px(814), px(548)); at(glass, 104, 390)
        self.vw, self.vh = px(700), px(525)
        self.screen = Pic(self.vw, self.vh); at(self.screen, 122, 402)
        self.osd = Gtk.DrawingArea(content_width=px(806), content_height=px(525)); self.osd.set_draw_func(self.draw); at(self.osd, 122, 402)
        self.lamp = Gtk.Box(visible=False); self.lamp.add_css_class('lamp'); self.lamp.set_size_request(px(22), px(22)); at(self.lamp, 786, 305)
        for id_, x, y, w, h, name in KEYS:
            b = Gtk.Button(tooltip_text=name, focus_on_click=False); b.add_css_class('k')
            b.update_property([Gtk.AccessibleProperty.LABEL], [name])
            b.set_size_request(px(w), px(h)); b.connect('clicked', lambda _b, i=id_: self.press(i)); at(b, x - w / 2, y - h / 2)
        x = Gtk.Button(label='×', tooltip_text='Close', focus_on_click=False); x.add_css_class('k'); x.add_css_class('x')
        x.set_size_request(26, 26); x.connect('clicked', lambda *_: self.close()); fixed.put(x, px(PAD + 1446) - 18, px(PAD) - 2)
        self.set_child(Gtk.WindowHandle(child=fixed))

    def draw(self, area, cr, w, h, *_):
        k, s = self.k / .5533, self.s
        T = lambda t, x, y, z=23, **kw: text(cr, t, x, y, z * k, **kw)
        vw, vh, m, dy = self.vw, self.vh, 9 * k, 22 * k
        if not self.on:
            T('Off. Press POWER', vw / 2, vh / 2 - dy, 27, align=.5, color=(.56, .7, .74)); return
        if self.view == 'menu':
            cr.set_source_rgba(.04, .14, .18, .94); cr.rectangle(0, 0, vw, vh); cr.fill()
            T('Menu', m, m * .5, 25, color=(1, .7, .56), shadow=False)
            for i, (n, key, vals) in enumerate(MENU):
                y = (35 + i * 27) * k
                if i == self.row:
                    cr.set_source_rgb(.85, .33, .12); cr.rectangle(m * .6, y, vw - m * 1.2, 26 * k); cr.fill()
                T(n, m * 1.5, y, 25, shadow=False); T(f'< {vals[s[key]]} >', vw - m * 1.5, y, 25, align=1, shadow=False)
        elif self.view == 'play':
            if not self.items:
                T('No photos yet', vw / 2, vh / 2 - dy, 30, align=.5)
            elif s['info'] == 0:
                f = self.items[self.i]
                T('> ' + os.path.basename(f), m, m * .5); T(f'{self.i + 1}/{len(self.items)}', vw - m, m * .5, align=1)
                if f.endswith('.MP4'):
                    T('Middle button plays', m, vh - dy - m)
        elif self.review_id:
            T('> ' + self.shot_name, m, m * .5)
        else:
            if self.err:
                T(self.err, vw / 2, vh / 2 - dy, 27, align=.5); T('Middle button tries again', vw / 2, vh / 2 + dy * .4, 23, align=.5)
            elif not self.cam.is_live:
                T('Starting...', vw / 2, vh / 2 - dy, 27, align=.5)
            elif s['info'] == 0:
                movie, y = self.movie(), m * .5
                if self.rec:
                    T(f'REC {self.sec // 60}:{self.sec % 60:02d}', m, y, 27, color=(1, .38, .26))
                else:
                    left = [MODES[s['mode']]] + ([COLORS[s['color']]] if movie and s['color'] else []) + ([] if movie else ['Flash ' + FLASH[s['flash']]])
                    left += ([f"Timer {TIMER[s['timer']]}s"] if s['timer'] else []) + (['Close-up'] if self.close_up else [])
                    for i, t in enumerate(left):
                        T(t, m, y + i * dy)
                right = ['640x480', 'Sound ' + ON[s['sound']]] if movie else ['0.7M ' + MENU[0][2][s['quality']]]
                for i, t in enumerate(right):
                    T(t, vw - m, y + i * dy, align=1)
                if s['ev']:
                    T(f"EV {s['ev']:+d}.0", m, vh - dy - m)
                T(time.strftime('%H:%M'), vw - m, vh - dy - m, align=1)
                cr.set_line_width(2 * k); cr.set_source_rgb(*((.62, 1, .54) if self.busy else (.96, .98, .91)))
                a, b, c, d, e = vw * .38, vh * .36, vw * .62, vh * .64, vw * .05
                for x0, sx in ((a, 1), (c, -1)):
                    cr.move_to(x0 + sx * e, b); cr.line_to(x0, b); cr.line_to(x0, d); cr.line_to(x0 + sx * e, d); cr.stroke()
                cx, top, hh = vw + (w - vw) / 2, vh * .13, vh * .56
                T('T', cx, top - dy * 1.2, align=.5); T('W', cx, top + hh + 2, align=.5); T(f'{self.total_zoom():.1f}x', cx, vh - dy - m, 21, align=.5)
                cr.set_source_rgb(.81, .91, .92); cr.set_line_width(1); cr.rectangle(cx - 4 * k, top, 8 * k, hh); cr.stroke()
                z = (self.zoom - 1) / 2 * hh
                cr.set_source_rgb(.85, .33, .12); cr.rectangle(cx - 4 * k, top + hh - z, 8 * k, z); cr.fill()
            if self.count:
                T(str(self.count), vw / 2, vh * .27, 130, align=.5)
        if self.msg:
            cr.set_source_rgba(.04, .14, .18, .85); cr.rectangle(vw * .12, vh / 2 - 19 * k, vw * .76, 38 * k); cr.fill()
            T(self.msg, vw / 2, vh / 2 - 16 * k, 28, align=.5, shadow=False)

    def tell(self, t):
        self.msg = t
        if self.msg_id:
            GLib.source_remove(self.msg_id)
        def off():
            self.msg = ''; self.msg_id = 0; self.osd.queue_draw(); return False
        self.msg_id = GLib.timeout_add(1300, off)
        self.osd.queue_draw()

    def sound(self, name):
        if self.s['beeps'] == 0 and not os.environ.get('DIGICAM_QUIET'):
            try:
                Gio.Subprocess.new(['pw-play', f'{HERE}/{name}.wav'], Gio.SubprocessFlags.STDERR_SILENCE)
            except GLib.Error as e:
                log(e.message)

    # ---- camera state
    def movie(self):
        return MODES[self.s['mode']] == 'Movie'

    def total_zoom(self):
        return self.zoom * (1.5 if self.close_up else 1)

    def look(self):
        name = COLORS[self.s['color']] if self.movie() else MODES[self.s['mode']]
        self.cam.apply(name=name, ev=self.s['ev'], zoom=self.total_zoom(), mirror=self.s['mirror'] == 1)

    def live(self):
        self.end_review(); self.stop_player()
        self.view, self.err = 'live', ''
        if self.on and not self.away:
            self.look(); self.cam.start()
            self.screen.show(self.cam.paintable)
        self.awake(); self.osd.queue_draw()

    def dark(self):
        """Turn the webcam off and leave the screen black."""
        self.cancel(); self.cam.stop(); self.screen.show(None)

    def on_live(self):
        self.err = ''; self.osd.queue_draw()

    def on_cam_error(self, _c, t):
        self.cancel(); self.screen.show(None); self.err = t; self.osd.queue_draw()

    def set_away(self, away):
        """Minimized, on a hidden workspace, or the screen is locked."""
        if away == self.away:
            return
        self.away = away
        if away:
            self.stop_rec(); self.dark()
            if self.player:
                self.player.set_state(Gst.State.PAUSED)
        elif self.on and self.view in ('live', 'menu'):
            self.live()

    def awake(self):
        if self.idle_id:
            GLib.source_remove(self.idle_id)
        self.idle_id = GLib.timeout_add_seconds(IDLE, self.asleep)

    def asleep(self):
        self.idle_id = 0
        if self.rec or self.busy:
            self.awake()
        elif self.on and self.view != 'play':
            self.on = False; self.view = 'live'; self.dark(); self.osd.queue_draw()
        return False

    def cancel(self):
        """Drop a running countdown or a photo that was about to be taken."""
        if self.tick_id:
            GLib.source_remove(self.tick_id); self.tick_id = 0
        self.count = 0; self.busy = False; self.lamp.set_visible(self.rec is not None); self.unflash()

    # ---- taking pictures
    def new_path(self, kind, ext):
        os.makedirs(PHOTOS, exist_ok=True)
        used = [int(m[1]) for f in os.listdir(PHOTOS) if (m := re.match(r'(?:DSC|MOV)(\d{5})\.', f))]
        self.s['last'] = max([self.s['last'], *used]) + 1
        self.save()
        return os.path.join(PHOTOS, f"{kind}{self.s['last']:05d}.{ext}")

    def after(self, ms, fn):
        def go():
            self.tick_id = 0; fn(); return False
        self.tick_id = GLib.timeout_add(ms, go)

    def shoot(self):
        if self.rec:
            return self.stop_rec()
        if self.view != 'live' or self.review_id:
            return self.live()
        if self.err:
            return self.live()
        if self.busy or not self.cam.is_live:
            return
        self.busy = True
        go = self.start_rec if self.movie() else self.snap
        left = TIMER[self.s['timer']]
        if not left:
            self.sound('ready'); self.osd.queue_draw(); return self.after(230, go)

        def tick():
            nonlocal left
            self.count = left; self.osd.queue_draw()
            if not left:
                self.lamp.set_visible(False); return go()
            self.sound('beep'); self.lamp.set_visible(True); GLib.timeout_add(350, lambda: self.lamp.set_visible(self.rec is not None))
            left -= 1
            self.after(1000, tick)
        tick()

    def snap(self):
        f = self.s['flash']
        if f == 0:
            def measure(sample):
                d = frame_bytes(sample)
                lum = sum(d[1::4004]) / len(d[1::4004])
                GLib.idle_add(lambda: self.busy and self.expose(lum < 62) and False)
                return False
            self.cam.take(measure)
        else:
            self.expose(f == 1)

    def expose(self, flash):
        if flash:
            w = self.flash_win = Gtk.Window(decorated=False, transient_for=self); w.add_css_class('flash')
            mon = self.get_display().get_monitor_at_surface(self.get_surface())
            w.fullscreen_on_monitor(mon) if mon else w.fullscreen()
            w.present()
            self.after(750, self.grab)      # long enough for the webcam to adjust
        else:
            self.grab()

    def unflash(self):
        if self.flash_win:
            self.flash_win.destroy(); self.flash_win = None

    def grab(self):
        if not self.cam.pipe:
            return self.cancel()
        def got(sample):
            GLib.idle_add(self.got_photo, frame_bytes(sample)); return False
        self.cam.take(got)

    def got_photo(self, data):
        self.unflash(); self.sound('shutter')
        if not self.busy:
            return False
        try:
            path = self.new_path('DSC', 'JPG')
        except OSError as e:
            log(e); self.busy = False; self.tell('Cannot save here'); return False
        q, st = self.s['quality'], self.s['stamp'] == 0

        def work():
            try:
                save_photo(data, path, q, st); GLib.idle_add(self.review, path)
            except Exception as e:  # disk full, for example
                log(repr(e)); GLib.idle_add(self.review, None)
        threading.Thread(target=work).start()
        return False

    def review(self, path):
        self.busy = False
        if not path:
            self.tell('Photo not saved')
        elif self.on and self.view == 'live' and not self.away:
            self.screen.show(Gdk.Texture.new_from_filename(path))
            self.shot_name = os.path.basename(path)
            self.review_id = GLib.timeout_add(1500, lambda: self.end_review() or False); self.osd.queue_draw()
        return False

    def end_review(self):
        if self.review_id:
            GLib.source_remove(self.review_id); self.review_id = 0
            self.screen.show(self.cam.paintable); self.osd.queue_draw()

    def start_rec(self):
        self.busy = False; self.count = 0
        try:
            self.rec = Recorder(self.new_path('MOV', 'MP4'), self.s['sound'] == 0,
                                stamp_text(time.localtime()) if self.s['stamp'] == 0 else '', self.rec_done)
        except (GLib.Error, OSError) as e:
            log(e); self.rec = None; self.tell('Movie does not work'); return
        self.cam.film(self.rec.push)
        self.lamp.set_visible(True); self.sec = 0; begun = time.monotonic(); rec = self.rec

        def second():
            if self.rec is not rec or rec.ending:
                return False
            self.sec = int(time.monotonic() - begun); self.osd.queue_draw()
            if self.sec >= LONGEST:
                self.stop_rec()
            return True
        GLib.timeout_add(500, second); self.osd.queue_draw()

    def stop_rec(self):
        if self.rec and not self.rec.ending:
            if self.cam.pipe:
                self.cam.film(None)
            self.rec.stop(); self.sound('stop')

    def rec_done(self, ok):
        self.rec = None; self.lamp.set_visible(False); self.awake()
        self.tell('Movie saved' if ok else 'Movie not saved')
        if self.closing:
            self.close()

    # ---- playback
    def show_item(self):
        self.stop_player()
        self.i = max(0, min(self.i, len(self.items) - 1))
        if not self.items:
            self.screen.show(None)
        elif self.items[self.i].endswith('.MP4'):
            sink = Gst.ElementFactory.make('gtk4paintablesink')
            p = self.player = Gst.ElementFactory.make('playbin3')
            p.set_property('video-sink', sink); p.set_property('uri', Gst.filename_to_uri(self.items[self.i]))
            self.screen.show(sink.get_property('paintable'))
            bus = p.get_bus(); bus.add_signal_watch()
            bus.connect('message::eos', lambda *_: (p.set_state(Gst.State.PAUSED), p.seek_simple(Gst.Format.TIME, Gst.SeekFlags.FLUSH, 0)))
            bus.connect('message::error', lambda _b, m: (log(*m.parse_error()), self.tell('Cannot play this')))
            p.set_state(Gst.State.PAUSED)
        else:
            try:
                self.screen.show(Gdk.Texture.new_from_filename(self.items[self.i]))
            except GLib.Error:
                self.screen.show(None); self.tell('Cannot open this')
        self.osd.queue_draw()

    def stop_player(self):
        if self.player:
            self.player.get_bus().remove_signal_watch(); self.player.set_state(Gst.State.NULL); self.player = None

    def playback(self):
        self.end_review(); self.dark(); self.view = 'play'; self.i = 0
        try:
            fs = [f for f in os.listdir(PHOTOS) if re.match(r'(DSC|MOV)\d{5}\.(JPG|MP4)$', f)]
        except OSError:
            fs = []
        self.items = [os.path.join(PHOTOS, f) for f in sorted(fs, key=lambda f: f[3:8], reverse=True)]
        self.show_item()

    # ---- buttons
    def save(self):
        os.makedirs(os.path.dirname(CONF), exist_ok=True)
        with open(CONF + '.part', 'w') as f:
            json.dump(self.s, f)
        os.replace(CONF + '.part', CONF)

    def step(self, key, n, d=1):
        self.s[key] = (self.s[key] + d) % n

    def press(self, id_):
        self.awake()
        if id_ == 'power':
            self.stop_rec(); self.on = not self.on
            if self.on:
                self.live()
            else:
                self.end_review(); self.stop_player(); self.view = 'live'; self.dark()
            self.osd.queue_draw(); return
        if not self.on:
            return
        if id_ in ('wide', 'tele'):
            if self.view == 'live':
                self.zoom = max(1.0, min(3.0, self.zoom + (.25 if id_ == 'tele' else -.25))); self.look()
        elif id_ == 'shutter' or (id_ == 'ok' and self.view == 'live'):
            self.shoot()
        elif self.busy or (self.rec and not self.rec.ending):
            self.tell('Recording' if self.rec else 'Wait')
        elif id_ == 'play':
            self.live() if self.view == 'play' else self.playback()
        elif id_ == 'menu':
            if self.view == 'play':
                self.live()
            self.end_review(); self.msg = ''; self.view = 'live' if self.view == 'menu' else 'menu'
        elif id_ == 'dial':
            if self.view == 'play':
                self.live()
            self.view = 'live'; self.step('mode', len(MODES)); self.tell(MODES[self.s['mode']])
        elif id_ == 'info':
            self.step('info', 2)
        elif id_ == 'bin':
            self.delete()
        elif self.view == 'menu':
            if id_ in ('up', 'down'):
                self.row = (self.row + (1 if id_ == 'down' else -1)) % len(MENU)
            else:
                key, vals = MENU[self.row][1:]
                self.step(key, len(vals), -1 if id_ == 'left' else 1)
                if key in ('finish', 'size'):
                    self.build(); self.screen.show(self.cam.paintable)
        elif self.view == 'play':
            if id_ in ('left', 'right') and self.items:
                self.i += 1 if id_ == 'left' else -1; self.show_item()
            elif id_ == 'ok':
                if self.player:
                    playing = self.player.get_state(0)[1] == Gst.State.PLAYING
                    self.player.set_state(Gst.State.PAUSED if playing else Gst.State.PLAYING)
                else:
                    self.live()
        elif id_ == 'up':
            self.step('flash', 3); self.tell('Flash: ' + FLASH[self.s['flash']])
        elif id_ == 'down':
            self.step('timer', 3); t = TIMER[self.s['timer']]; self.tell('Self-timer: ' + (f'{t} s' if t else 'Off'))
        elif id_ == 'right':
            self.close_up = not self.close_up; self.tell('Close-up: ' + ('On' if self.close_up else 'Off'))
        elif id_ == 'left':
            self.s['ev'] = EVS[(EVS.index(self.s['ev']) + 1) % 5]; self.tell(f"Brightness: {self.s['ev']:+d}" if self.s['ev'] else 'Brightness: 0')
        self.look(); self.save(); self.osd.queue_draw()

    def delete(self):
        if self.view != 'play' or not self.items:
            return self.tell('Open playback first')
        self.stop_player()
        try:
            Gio.File.new_for_path(self.items[self.i]).trash()
        except GLib.Error as e:
            log(e.message); return self.tell('Could not delete')
        self.items.pop(self.i); self.show_item(); self.tell('Moved to Trash')

    def on_key(self, _c, val, _code, mods):
        name = Gdk.keyval_name(val)
        if mods & Gdk.ModifierType.CONTROL_MASK:
            if name in ('q', 'w'):
                self.close(); return True
            return False
        if name == 'Escape':
            if self.view in ('play', 'menu'):
                self.live()
            else:
                self.close()
            return True
        if name in ('space', 'Return') and self.get_focus_visible() and isinstance(self.get_focus(), Gtk.Button):
            return False
        if name in PRESS:
            self.press(PRESS[name]); return True
        return False

    closing = False

    def on_close(self, *_):
        if self.rec:                        # finish writing the movie first
            self.closing = True; self.stop_rec(); return True
        self.dark(); self.stop_player()
        for i in (self.idle_id, self.msg_id):
            if i:
                GLib.source_remove(i)
        self.idle_id = self.msg_id = 0
        Gio.bus_get_sync(Gio.BusType.SESSION).signal_unsubscribe(self.lock)
        return False


class App(Gtk.Application):
    def __init__(self):
        super().__init__(application_id=APP_ID)

    def do_startup(self):
        Gtk.Application.do_startup(self)
        css = Gtk.CssProvider(); css.load_from_string(CSS)
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

    def do_activate(self):
        w = self.get_active_window()
        (w or Digicam(self)).present()


def main():
    Gst.init(None)
    app = App()
    for s in (signal.SIGINT, signal.SIGTERM):
        GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, s, lambda: [w.close() for w in app.get_windows()] and False)
    return app.run(None)


if __name__ == '__main__':
    sys.exit(main())
