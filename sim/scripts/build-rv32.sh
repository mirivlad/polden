#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
"${CLANG:-clang}" --target=wasm32 -std=c11 -O3 -ffreestanding -fwrapv -nostdlib \
  -Wl,--no-entry,--strip-all,--allow-undefined,--export=init,--export=tick,--export=registers \
  -Wl,--export=sleeping,--export=match_low,--export=match_high,--export=set_low,--export=set_high \
  cores/rv32/core.c -o "${1:-public/rv32.wasm}"
