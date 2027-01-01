set -eu
test -f ../deploy.mjs
node --check control.mjs
node --check wireless.mjs
node --check pixel-control.mjs
cp -p ../control.mjs ../control.mjs.before-wireless
mv wireless.mjs ../wireless.mjs
mv pixel-control.mjs ../pixel-control.mjs
mv control.mjs ../control.mjs
echo "Manager port reporting installed"
