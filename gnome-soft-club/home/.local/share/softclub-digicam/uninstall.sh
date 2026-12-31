#!/bin/sh
# Removes the digicam app. Photos in ~/Pictures/Digicam are kept.
S=org.gnome.settings-daemon.plugins.media-keys; P=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom3/
drop() { python3 -c 'import sys,ast; v=ast.literal_eval(sys.argv[1]) if sys.argv[1][0]=="[" else []; print([x for x in v if x!=sys.argv[2]])' "$1" "$2"; }
gsettings set org.gnome.shell favorite-apps "$(drop "$(gsettings get org.gnome.shell favorite-apps)" local.softclub.Digicam.desktop)"
if [ "$(gsettings get $S.custom-keybinding:$P name)" = "'Digicam'" ]; then
  gsettings set $S custom-keybindings "$(drop "$(gsettings get $S custom-keybindings)" $P)"; dconf reset -f $P
fi
rm -f "$HOME/.local/share/applications/local.softclub.Digicam.desktop" "$HOME/.local/share/icons/hicolor/256x256/apps/local.softclub.Digicam.png"
rm -rf "$HOME/.config/softclub-digicam" "$HOME/.local/share/softclub-digicam"
echo 'Digicam removed. Your photos are still in Pictures/Digicam.'
