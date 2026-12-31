#!/bin/sh
# Applies the plain night glass look to the Ly login screen.
# Run with: sudo sh ~/ly-softclub/install.sh
set -e
from=$(dirname "$(readlink -f "$0")")
to=${LY_DIR:-/etc/ly}
[ -w "$to/config.ini" ] || { echo "Please run this with sudo."; exit 1; }
# Keep the first original, even if this is run twice.
[ -e "$to/config.ini.before-softclub" ] || cp -p "$to/config.ini" "$to/config.ini.before-softclub"
install -m 644 "$from/softclub.vtrgb" "$to/softclub.vtrgb"
install -m 755 "$from/softclub.sh" "$to/softclub.sh"
install -m 755 "$from/restore.sh" "$to/restore.sh"
install -m 644 "$from/config.ini" "$to/config.ini"
echo "Done. Restart the laptop to see the new login screen."
echo "To go back: sudo sh $to/restore.sh"
