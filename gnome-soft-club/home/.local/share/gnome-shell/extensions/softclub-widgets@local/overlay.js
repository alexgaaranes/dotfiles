// A see-through sheet over the whole screen that takes the keyboard and mouse
// while something is open on it. A click beside the content closes it.
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class Overlay {
    // onKey(keysym, action, state) returns true when it used the key. onClose runs
    // once, after the keyboard is given back. onEscape returns true to stay open.
    constructor({onKey, onOutside, onClose, onEscape, dim = false}) {
        this._onClose = onClose;
        this.root = new St.Widget({reactive: true});
        this.root.add_constraint(new Clutter.BindConstraint({
            source: global.stage, coordinate: Clutter.BindCoordinate.ALL,
        }));
        this._sheet = new St.Widget({reactive: true, style_class: dim ? 'softclub-dim' : ''});
        this._sheet.add_constraint(new Clutter.BindConstraint({
            source: this.root, coordinate: Clutter.BindCoordinate.SIZE,
        }));
        const outside = new Clutter.ClickGesture({recognize_on_press: true});
        outside.connect('recognize', () => (onOutside ?? (() => this.close()))());
        this._sheet.add_action(outside);
        this.root.add_child(this._sheet);

        const keys = new Clutter.KeyController();
        keys.connect('key-press', () => {
            const [, keysym, keycode] = keys.get_key();
            const [, pressed, latched, locked] = keys.get_state();
            if (keysym === Clutter.KEY_Escape) {
                if (!onEscape?.())
                    this.close();
                return Clutter.EVENT_STOP;
            }
            const action = global.display.get_keybinding_action(keycode, pressed | latched | locked);
            return onKey?.(keysym, action, pressed) ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
        });
        this.root.add_action(keys);

        Main.uiGroup.add_child(this.root);
        this.root.connect('destroy', () => {
            this.root = null;
            this.close();
        });
        Main.layoutManager.connectObject('system-modal-opened', () => this.close(), this);
        this._grab = Main.pushModal(this.root);
    }

    // Gives the keyboard and mouse back; the content may still slide away.
    close() {
        if (this._closed)
            return;
        this._closed = true;
        Main.layoutManager.disconnectObject(this);
        if (this._grab)
            Main.popModal(this._grab);
        this._grab = null;
        if (this.root)
            this.root.reactive = this._sheet.reactive = false;
        this._onClose?.();
    }

    destroy() {
        this.close();
        this.root?.destroy();
    }
}
