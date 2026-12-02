#!/bin/sh
# Copies the game into the Helm chart so it can run from a ConfigMap on the
# stock node image. Run after changing anything in server/ or public/, or
# after upgrading ws.
set -eu
cd "$(dirname "$0")/.."
APP=chart/palm-heat/app
rm -rf "$APP"
mkdir -p "$APP/node_modules/ws"
cp -R server public "$APP/"
cp -R node_modules/ws/lib node_modules/ws/index.js node_modules/ws/wrapper.mjs \
      node_modules/ws/browser.js node_modules/ws/package.json node_modules/ws/LICENSE "$APP/node_modules/ws/"
echo "synced $(find "$APP" -type f | wc -l | tr -d ' ') files into $APP"
