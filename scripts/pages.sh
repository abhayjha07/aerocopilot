#!/bin/sh
set -eu
cd "$(dirname "$0")/../frontend"
NEXT_PUBLIC_PAGES=true npm run build
test -f .demo-data/catalog.json
cp -R .demo-data out/samples
touch out/.nojekyll
sed 's|href="/">← Workbench|href="../">← Workbench|' public/lab/index.html >out/lab/index.html
