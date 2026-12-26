#!/usr/bin/env bash
# Run from sim/. The build uses a fresh directory, never an existing checkout.
set -euo pipefail
root=$PWD
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if [[ -d "$root/vendor/engine" ]]; then
  export SIM_ENGINE_SOURCES="$root/vendor/engine"
fi
(cd "$work" && SIM_LAB_BUILD=1 bash "$root/experiments/ngspice/build.sh")
node scripts/check-engine.cjs "$work/easy/wasm-lib"
mkdir -p .engine
cp "$work"/easy/wasm-lib/{ngspice.js,ngspice.wasm,NGSPICE-AUTHORS.txt,NGSPICE-COPYING.txt} .engine/
cp "$work/easy/LICENSE" .engine/Wrapper-LICENSE.txt
cp "$work/easy/third_party/emsdk/upstream/emscripten/LICENSE" .engine/EMSCRIPTEN-LICENSE.txt
