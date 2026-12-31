#!/bin/sh
# Soft Club colours for the Ly login screen on tty2.
# Always reports success, so a problem here can never stop the login screen.
/usr/bin/setvtrgb -C /dev/tty2 /etc/ly/softclub.vtrgb
exit 0
