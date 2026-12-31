# Soft Club (GNOME Dotfiles)
A **Gen X Soft Club** themed dotfiles for **GNOME 51**: glossy silver and teal, real photos, and gadgets from around 2000. <br><br>

### Images<br>

*desktop*<br>
<img src="./images/desktop.png" width=750px>
<br><br>
*floppy disk Alt+Tab*<br>
<img src="./images/floppy-alt-tab.png" width=750px>
<br><br>
*vinyl selector*<br>
<img src="./images/vinyl-selector.png" width=750px>
<br><br>
*widget menu*<br>
<img src="./images/widget-menu.png" width=450px>
<br><br>
*flip phone launcher*<br>
<img src="./images/flip-phone.png" width=300px>
<br><br>
*sticky notes*<br>
<img src="./images/sticky-notes.png" width=390px>
<br><br>
*volume bar*<br>
<img src="./images/volume.png" width=520px>
<hr>

## Widgets

All of these except the digicam live in one GNOME extension, `softclub-widgets@local`, with one settings window. The digicam is a small app of its own.

```
- clock, date and caption
- spinning Spotify record + vinyl selector
- departure board, weather pass, system monitor
- focus timer
- pager notifications
- flip phone launcher
- floppy disk Alt+Tab
- paper sticky notes
- volume and brightness bar
- photos by time of day
- Phosphor top bar icons, silver pointer, UI sounds
- digicam (webcam photos and short movies)
```

## Utils

```
- gnome-shell
- ghostty
- tmux
- nvim
- fastfetch
- btop
- cava
- yazi
- zellij
- spicetify
- ly
- tlp
```

## Hardware Info

```
- Aspire A514-54
- 11th Gen i3-1115G4 (4)
- Tiger Lake-LP GT2 [UHD Graphics G4]
- 1920x1080
```

## Software Info

```
- Arch Linux
- GNOME 51 (Wayland)
- zsh + starship
```

## What is here

| Folder | Holds | Goes to |
|---|---|---|
| `home/` | Extension, digicam app, shell theme, icons, pointer, fonts, photos and terminal configs | `~` |
| `home/ly-softclub/` | Ly login screen files and their installer | `/etc/ly`, through its `install.sh` |
| `system/` | TLP charger fix, and the touchpad restart script behind Super+minus | `/etc`, `/usr/local/bin` |
| `gnome/` | GNOME settings, one file per area | dconf |

## After a GNOME update

Your files normally survive an update. If the Soft Club widgets vanish, the extension probably doesn't list the new GNOME version yet:

1. Run `gnome-extensions info softclub-widgets@local`. `OUT OF DATE` means that is the cause.
2. Add the new version number to `shell-version` in `~/.local/share/gnome-shell/extensions/softclub-widgets@local/metadata.json`, then log out and in.
3. If it shows `ERROR` instead, read `journalctl --user -b -g softclub`.

If Spotify loses its colours after an update, close Spotify and run `spotify-softclub on`.

## Restore on a new laptop

Run these from the `gnome-soft-club` folder.

Paths inside some files assume the user name `rednuerocs`. With another name, search for it first: `grep -rn rednuerocs home gnome`.

1. Install the packages:

   ```sh
   sudo pacman -S --needed git gnome-shell gnome-control-center gnome-tweaks extension-manager \
     oxygen-icons oxygen-sounds gsfonts noto-fonts noto-fonts-cjk \
     ghostty neovim tmux zsh starship zoxide fzf fastfetch ripgrep fd nodejs npm tree-sitter-cli \
     btop yazi tlp ly brightnessctl kbd pipewire wireplumber thunar \
     python-gobject python-cairo gst-plugin-gtk4 gst-plugins-good gst-plugins-bad gst-plugins-ugly
   yay -S spotify smile
   ```

   cava and zellij settings are saved too, so add those two if you use them.
2. Install FiraCode Nerd Font (the terminal font). Here it was put in `/usr/local/share/fonts/FiraCode` by hand, from <https://www.nerdfonts.com>.
3. Move aside any config you want to keep, because this step overwrites files of the same name. Then copy everything into place:

   ```sh
   cp -a home/. ~/
   mkdir -p ~/.icons && ln -sfn ~/.local/share/icons/SoftClub-Silver ~/.icons/SoftClub-Silver
   fc-cache -f
   ```

4. In Extension Manager, install Dash to Dock, Vitals, Clipboard Indicator, AppIndicator, User Themes, Smile and Hibernate Power Menu.
5. Load the GNOME settings:

   ```sh
   load() { dconf load "$2" < "gnome/$1.ini"; }
   load softclub-widgets /org/gnome/shell/extensions/softclub-widgets/
   load dash-to-dock     /org/gnome/shell/extensions/dash-to-dock/
   load user-theme       /org/gnome/shell/extensions/user-theme/
   load vitals           /org/gnome/shell/extensions/vitals/
   load clipboard        /org/gnome/shell/extensions/clipboard-indicator/
   load interface        /org/gnome/desktop/interface/
   load background       /org/gnome/desktop/background/
   load sound            /org/gnome/desktop/sound/
   load wm               /org/gnome/desktop/wm/
   load media-keys       /org/gnome/settings-daemon/plugins/media-keys/
   load shell-keys       /org/gnome/shell/keybindings/
   load shell            /org/gnome/shell/
   ```

6. Log out and in. Then open the Soft Club app and type your city again for the weather pass, plus your caption lines and any vinyl links. Those are left out on purpose.
7. tmux: the catppuccin plugin must be downloaded before the Soft Club colours go inside it.

   ```sh
   mv ~/.tmux/plugins/tmux/themes/catppuccin_softclub_tmux.conf /tmp/ && rm -r ~/.tmux/plugins/tmux
   git clone https://github.com/tmux-plugins/tpm ~/.tmux/plugins/tpm
   ~/.tmux/plugins/tpm/bin/install_plugins
   mv /tmp/catppuccin_softclub_tmux.conf ~/.tmux/plugins/tmux/themes/
   ```

8. Neovim: open `nvim` once and let it install its plugins. `lazy-lock.json` pins the versions.
9. Spotify colours: install Spicetify into `~/.local/share/spicetify`, link it into `~/.local/bin`, open Spotify once, close it, then run `spotify-softclub on`.
10. Charger fix, only for this laptop model: `sudo cp system/etc/tlp.d/10-charger.conf /etc/tlp.d/ && sudo tlp start`
11. Touchpad restart: `sudo install -m 755 system/usr/local/bin/restart-touch.sh /usr/local/bin/`
12. Login screen: `sudo sh ~/ly-softclub/install.sh`, then restart. To undo it: `sudo sh /etc/ly/restore.sh`.

`.zshrc` also loads tools that are not listed here (nvm, pyenv, micromamba, bun, a manual JDK 21, Staden). Install them or remove their lines.

## Save new changes

These are copies, so the live files stay where they are. To refresh them:

```sh
./save.sh && git add -A . && git commit
```

`save.sh` skips the things listed below and stops if it finds something shaped like a token or a private link. It can't recognise every secret, and this repo is public, so look at `git diff` before you commit.

## Left out on purpose

- Five Motorola pager tones (Tune, Warble, Steps, Scale, Long), because their licence doesn't allow commercial use. The pager still lists them in its settings, but only Beeps plays from this copy. Recordings by `__flederwiesel__`: <https://freesound.org/people/__flederwiesel__/sounds/734415/> to 734419
- Weather city, custom caption lines, vinyl links, sticky note text and digicam photos
- Git identity, keys, shell history, logins and app data
- Other people's extensions and plugins, which are reinstalled from their source

## Credits

The [licence of this repo](../LICENSE) covers the code. Pictures, sounds, icons and fonts keep their own licences:

- Clouds, towers and lights photos, record, pager, phone, floppy disks, sticky notes, sounds and top bar icons: [CREDITS.txt](home/.local/share/gnome-shell/extensions/softclub-widgets@local/CREDITS.txt)
- Digicam body and sounds: [README.txt](home/.local/share/softclub-digicam/README.txt)
- Wing (by Brian Gaid), jet, sea and mist photos: CC0, recoloured
- Folder and app icons: recoloured from [Oxygen](https://invent.kde.org/frameworks/oxygen-icons) by KDE, LGPL
- Pointer: [CREDITS.txt](home/.local/share/icons/SoftClub-Silver/CREDITS.txt)
- Fonts: Michroma and VT323, SIL Open Font License
