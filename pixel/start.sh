#!/data/data/com.termux/files/usr/bin/bash
set -eu
umask 077
cd "$HOME/pixel-tv"
export SWITKOBO_DATA_DIR="$PWD/data"
export PORT=48765
exec 9>server.lock
flock -n 9 || exit 0
export START_SOURCE="${1:-boot}"
termux-wake-lock
trap 'termux-wake-unlock' EXIT
node ./supervisor.mjs
