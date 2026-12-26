#!/usr/bin/env bash
# Create a local source bundle from a committed revision. Never publish from this script.
set -euo pipefail
out=${1:?Usage: bash scripts/source-kit.sh OUTPUT.tar.gz}
root=$(git rev-parse --show-toplevel)
rev=$(git rev-parse HEAD)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
kit="$work/polden-sim"
mkdir -p "$kit/vendor/engine"
git -C "$root" archive "$rev:sim" | tar -xf - -C "$kit"
printf '%s\n' "$rev" > "$kit/REVISION"
wrapper=$(sed -n 's/^revision=//p' "$kit/experiments/ngspice/build.sh")
[[ $wrapper =~ ^[0-9a-f]{40}$ ]]
git init -q "$work/easy"
git -C "$work/easy" fetch -q --depth 1 https://github.com/easyeda/eext-simulation-with-ngspice.git "$wrapper"
git -C "$work/easy" archive "$wrapper" LICENSE third_party wasm-build | tar -xf - -C "$kit/vendor/engine"
(
  cd "$kit"
  version=$(node -p "require('./package-lock.json').packages['node_modules/zod'].version")
  npm pack --ignore-scripts --silent --pack-destination vendor "zod@$version"
  node - "$version" <<'JS'
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const expected = require('./package-lock.json').packages['node_modules/zod'].integrity
const file = fs.readFileSync('vendor/zod-' + process.argv[2] + '.tgz')
require('node:assert/strict').equal('sha512-' + createHash('sha512').update(file).digest('base64'), expected)
JS
  find . -type f ! -path './SHA256SUMS' -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > SHA256SUMS
)
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$(git show -s --format=%ct "$rev")" \
    -C "$work" -cf - polden-sim | gzip -n > "$out"
sha256sum "$out"
