#!/usr/bin/env bash
# Create a local source bundle from a committed revision. Never publish from this script.
set -euo pipefail
out=${1:?Usage: bash scripts/source-kit.sh OUTPUT.tar.gz}
root=$(git rev-parse --show-toplevel)
rev=$(git rev-parse HEAD)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
kit="$work/polden-sim/sim"
mkdir -p "$kit/vendor/engine"
git -C "$root" archive "$rev:sim" | tar -xf - -C "$kit"
git -C "$root" archive "$rev" components pcb platform shared | tar -xf - -C "$work/polden-sim"
printf '%s\n' "$rev" > "$kit/REVISION"
wrapper=$(sed -n 's/^revision=//p' "$kit/experiments/ngspice/build.sh")
[[ $wrapper =~ ^[0-9a-f]{40}$ ]]
git init -q "$work/easy"
git -C "$work/easy" fetch -q --depth 1 https://github.com/easyeda/eext-simulation-with-ngspice.git "$wrapper"
git -C "$work/easy" archive "$wrapper" LICENSE third_party wasm-build | tar -xf - -C "$kit/vendor/engine"
(
  cd "$kit"
  for name in zod avr8js rp2040js; do
    version=$(node -p "require('./package-lock.json').packages['node_modules/$name'].version")
    curl --retry 3 -fsSL "https://registry.npmjs.org/$name/-/$name-$version.tgz" -o "vendor/$name-$version.tgz"
    node - "$version" "$name" <<'JS'
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const expected = require('./package-lock.json').packages['node_modules/'+process.argv[3]].integrity
const file = fs.readFileSync('vendor/'+process.argv[3]+'-' + process.argv[2] + '.tgz')
require('node:assert/strict').equal('sha512-' + createHash('sha512').update(file).digest('base64'), expected)
JS
  done
  find . -type f ! -path './SHA256SUMS' -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > SHA256SUMS
)
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$(git show -s --format=%ct "$rev")" \
    -C "$work" -cf - polden-sim | gzip -n > "$out"
sha256sum "$out"
