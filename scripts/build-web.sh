#!/usr/bin/env bash
# Copies the game into www/ for GitHub Pages and the Android app.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf www && mkdir -p www
cp index.html *.js manifest.webmanifest www/
cp -r vendor icons sounds www/
echo "www/ ready: $(du -sh www | cut -f1)"
