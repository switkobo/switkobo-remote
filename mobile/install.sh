#!/data/data/com.termux/files/usr/bin/bash
set -eu
umask 077
cd "$HOME/pixel-tv"
test -f manager/control.mjs
test -f start.sh
node --check mobile-new/server.mjs
node --check mobile-new/ui.js
mkdir -p mobile
cp mobile-new/* mobile/
chmod 600 mobile/*.key mobile/*.pfx
bash -n mobile/ensure.sh
node --check mobile/local-name.mjs
if ! grep -q 'mobile/ensure.sh' start.sh; then
  cp start.sh start.sh.before-mobile
  sed '/^umask 077/a bash "$HOME/pixel-tv/mobile/ensure.sh" || echo "Mobile dashboard unavailable" >&2' start.sh > start.sh.next
  bash -n start.sh.next
  chmod 700 start.sh.next
  mv start.sh.next start.sh
fi
if [ -f mobile/server.pid ]; then
  pid=$(cat mobile/server.pid)
  if [[ "$pid" =~ ^[0-9]+$ ]] && [ "$(readlink /proc/$pid/cwd)" = "$PWD/mobile" ] && grep -aq 'server.mjs' "/proc/$pid/cmdline"; then
    kill -TERM "$pid"
  fi
fi
bash mobile/ensure.sh
rm -f mobile-new/admin.key mobile-new/tls.key mobile-new/dashboard.pfx mobile-new/web.pfx mobile.tgz
/system/bin/log -t SwitMobile installed
