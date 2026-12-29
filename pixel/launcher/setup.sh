#!/data/data/com.termux/files/usr/bin/bash
# Run from the unpacked pixel directory inside Termux.
set -eu
umask 077
cd "$(dirname "$0")/.."
root="$HOME/pixel-tv"
test -f "$root/app/server.mjs"
command -v flock >/dev/null
command -v termux-wake-lock >/dev/null
node --check supervisor.mjs
mkdir -p "$HOME/.termux/boot"
if [ -f "$root/start.sh" ] && [ ! -f "$root/start.sh.before-home" ]; then
  cp "$root/start.sh" "$root/start.sh.before-home"
fi
cp supervisor.mjs "$root/supervisor.mjs"
cp start.sh "$root/start.sh"
chmod 700 "$root/start.sh"
boot="$HOME/.termux/boot/pixel-tv"
if [ -f "$boot" ] && [ ! -f "$root/boot.before-home" ]; then
  cp "$boot" "$root/boot.before-home"
fi
cat > "$boot" <<'BOOT'
#!/data/data/com.termux/files/usr/bin/bash
exec bash "$HOME/pixel-tv/start.sh" boot >> "$HOME/pixel-tv/start.log" 2>&1
BOOT
chmod 700 "$boot"
if ! grep -qF '# Switkobo Home startup' "$HOME/.bashrc" 2>/dev/null; then
  printf '\n' >> "$HOME/.bashrc"
  cat >> "$HOME/.bashrc" <<'HOOK'
# Switkobo Home startup
if [[ $- == *i* && -f "$HOME/pixel-tv/home-enabled" ]]; then
  nohup bash "$HOME/pixel-tv/start.sh" shell >> "$HOME/pixel-tv/start.log" 2>&1 </dev/null &
fi
# End Switkobo Home startup
HOOK
fi
touch "$root/home-enabled"
