#!/bin/sh
# Puts the previous Ly settings back. Run with: sudo sh /etc/ly/restore.sh
set -e
to=${LY_DIR:-/etc/ly}
cp -p "$to/config.ini.before-softclub" "$to/config.ini"
echo "Old login screen restored. Restart the laptop to see it."
