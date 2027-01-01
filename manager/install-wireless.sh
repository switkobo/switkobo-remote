set -eu
test -f ../deploy.mjs
node --check control.mjs
node --check health.mjs
node --check wireless.mjs
node --check pixel-control.mjs
cp -p ../control.mjs ../control.mjs.before-wireless
mv wireless.mjs ../wireless.mjs
mv pixel-control.mjs ../pixel-control.mjs
mv health.mjs ../health.mjs
mv control.mjs ../control.mjs
echo "Manager health and wireless reporting installed"
