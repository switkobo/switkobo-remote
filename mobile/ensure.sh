#!/data/data/com.termux/files/usr/bin/bash
set -eu
umask 077
cd "$HOME/pixel-tv/mobile"
(
  flock -n 7 || exit 0
  echo "$BASHPID" > supervisor.pid
  while true; do
    node ./server.mjs &
    child=$!
    echo "$child" > server.pid
    wait "$child" || true
    sleep 10
  done
) 7>mobile.lock 8>&- 9>&- </dev/null >>mobile.log 2>&1 &
