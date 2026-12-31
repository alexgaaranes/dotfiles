// The name under a highlighted record or window, set like the caption on the
// wallpaper: a wide title, a thin line and small print.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

export const NameTag = GObject.registerClass(
class SoftClubNameTag extends St.BoxLayout {
    _init(k) {
        super._init({
            style_class: 'softclub-nametag', orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.START,
        });
        this.style = `min-width: ${Math.round(300 * k)}px; max-width: ${Math.round(760 * k)}px;`;
        this._title = new St.Label({style_class: 'softclub-nametag-title'});
        this._title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._small = new St.Label({style_class: 'softclub-nametag-small'});
        this.add_child(this._title);
        this.add_child(new St.Widget({style_class: 'softclub-nametag-line', x_expand: true}));
        this.add_child(this._small);
    }

    setText(title, small) {
        this._title.text = title;
        this._small.text = small;
    }
});
