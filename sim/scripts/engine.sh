#!/usr/bin/env bash
# Run from sim/. The build uses a fresh directory, never an existing checkout.
set -euo pipefail
root=$PWD
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
(cd "$work" && bash "$root/experiments/ngspice/build.sh")
mkdir -p .engine
cp "$work"/easy/wasm-lib/{ngspice.js,ngspice.wasm,NGSPICE-AUTHORS.txt,NGSPICE-COPYING.txt} .engine/
cp "$work/easy/LICENSE" .engine/Wrapper-LICENSE.txt
