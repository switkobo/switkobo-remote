#!/data/data/com.termux/files/usr/bin/bash
set -eu
umask 077
cd "$HOME/pixel-tv/manager"
node --check control.mjs
node --check health.mjs
test -s manager.pub
if [ ! -f hostkey ]; then ssh-keygen -q -t ed25519 -N '' -f hostkey; fi
printf 'restrict %s\n' "$(cat manager.pub)" > authorized
cat > sshd.conf <<EOF
Port 48767
AddressFamily inet
HostKey $PWD/hostkey
PidFile $PWD/daemon.pid
AuthorizedKeysFile $PWD/authorized
PubkeyAuthentication yes
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
DisableForwarding yes
PermitTTY no
PermitUserRC no
PermitUserEnvironment no
MaxSessions 2
MaxAuthTries 2
LoginGraceTime 15
ForceCommand $PREFIX/bin/node $PWD/control.mjs
EOF
"$PREFIX/bin/sshd" -t -f "$PWD/sshd.conf"
cat > ensure.sh <<'EOF'
#!/data/data/com.termux/files/usr/bin/bash
cd "$HOME/pixel-tv/manager" || exit 1
umask 077
exec 8>ssh.lock
flock -n 8 || exit 0
if [ -s daemon.pid ] && kill -0 "$(cat daemon.pid)" 2>/dev/null; then exit 0; fi
"$PREFIX/bin/sshd" -f "$PWD/sshd.conf" 8>&-
EOF
bash ensure.sh
if ! grep -q 'manager/ensure.sh' ../start.sh; then
  cp ../start.sh ../start.sh.before-manager
  sed '/^umask 077/a bash "$HOME/pixel-tv/manager/ensure.sh" || echo "Manager failed to start" >&2' ../start.sh > ../start.sh.new
  chmod 700 ../start.sh.new
  bash -n ../start.sh.new
  mv ../start.sh.new ../start.sh
fi
awk '{print $1,$2}' hostkey.pub | /system/bin/log -t SwitHost
