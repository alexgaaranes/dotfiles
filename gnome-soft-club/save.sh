#!/bin/sh
# Copies the live settings from this laptop into the repo. Changes nothing outside this folder.
# Usage: ./save.sh, then look at `git diff` and commit.
set -eu
cd "$(dirname "$(readlink -f "$0")")"

# Paths under ~ to keep. A folder is mirrored, so files deleted live are deleted here too.
while read -r p; do
    [ -n "$p" ] || continue
    if [ -d "$HOME/$p" ]; then
        rm -rf "./home/$p"
        mkdir -p "home/$p"
        cp -a "$HOME/$p/." "home/$p/"
        find "home/$p" \( -name .git -o -name '*.bak' -o -name '*~' -o -name __pycache__ \) -prune -exec rm -rf {} +
    elif [ -e "$HOME/$p" ]; then
        mkdir -p "home/$(dirname "$p")"
        cp -p "$HOME/$p" "home/$p"
    else
        echo "Missing, kept the old copy: ~/$p"
    fi
done <<'LIST'
.zshrc
.zshenv
.tmux.conf
.tmux/plugins/tmux/themes/catppuccin_softclub_tmux.conf
.config/starship.toml
.config/ghostty
.config/nvim
.config/fastfetch
.config/fontconfig
.config/gtk-3.0/gtk.css
.config/gtk-4.0/gtk.css
.config/btop/btop.conf
.config/cava
.config/yazi
.config/zellij
.config/spicetify/config-xpui.ini
.config/spicetify/Themes/SoftClub
.config/autostart/y2k-login-sound.desktop
.local/bin/y2k-login-sound
.local/bin/spotify-softclub
.local/share/applications/softclub-settings.desktop
.local/share/applications/local.softclub.Digicam.desktop
.local/share/softclub-digicam
.local/share/icons/hicolor/256x256/apps/local.softclub.Digicam.png
.local/share/gnome-shell/extensions/softclub-widgets@local
.local/share/themes/softclub-gloss
.local/share/icons/oxygen-softclub
.local/share/icons/SoftClub-Silver
.local/share/fonts/michroma
.local/share/fonts/vt323
.local/share/sounds/__custom
Pictures/softclub
ly-softclub
LIST

# This repo is public. These five tones are CC BY-NC (no commercial use), so they stay out.
for t in tune warble steps scale long; do
    rm -f "home/.local/share/gnome-shell/extensions/softclub-widgets@local/sounds/pager-$t.ogg"
done
# Shell lines that only point at private projects.
sed -i -E '/^alias gemini-|^export ICSOS_HOME=|^# (GEMINI Aliases|ICS OS)$/d' home/.zshrc

mkdir -p system/etc/tlp.d
cp /etc/tlp.d/10-charger.conf system/etc/tlp.d/
mkdir -p system/usr/local/bin
cp /usr/bin/restart-touch.sh system/usr/local/bin/   # Super+minus runs this

# GNOME settings, one file per area. Personal values are dropped (see README).
mkdir -p gnome
dump() {
    dconf dump "$2" | grep -vE '^(weather-place|caption-line-[12]|records|command-history|looking-glass-history|app-picker-layout|photos-previous|silver-cursor-previous|welcome-dialog-last-shown-version)=' > "gnome/$1.ini" || true
}
dump softclub-widgets /org/gnome/shell/extensions/softclub-widgets/
dump dash-to-dock     /org/gnome/shell/extensions/dash-to-dock/
dump user-theme       /org/gnome/shell/extensions/user-theme/
dump vitals           /org/gnome/shell/extensions/vitals/
dump clipboard        /org/gnome/shell/extensions/clipboard-indicator/
dump interface        /org/gnome/desktop/interface/
dump background       /org/gnome/desktop/background/
dump sound            /org/gnome/desktop/sound/
dump wm               /org/gnome/desktop/wm/
dump mutter           /org/gnome/mutter/
dump media-keys       /org/gnome/settings-daemon/plugins/media-keys/
dump shell-keys       /org/gnome/shell/keybindings/
{ echo '[/]'; for k in enabled-extensions disabled-extensions favorite-apps; do
    v=$(dconf read /org/gnome/shell/$k); [ -z "$v" ] || echo "$k=$v"; done; } > gnome/shell.ini
find gnome -empty -delete

# Stop if anything looks like a secret. Prints file names only, never the values.
if grep -rlIE 'gh[pousr]_[A-Za-z0-9]{20}|github_pat_|sk-[A-Za-z0-9_-]{20}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30}|xox[abpr]-|BEGIN [A-Z ]*PRIVATE KEY|://[^/@ ]+:[^/@ ]+@|open\.spotify\.com/(playlist|album|track)/[A-Za-z0-9]' home system gnome; then
    echo "The files above may hold a secret or a private link. Check them before committing."
    exit 1
fi
echo "Saved. Review with: git status && git diff"
