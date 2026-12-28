#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
"${CLANG:-clang}" --target=wasm32 -std=c11 -O3 -ffreestanding -mbulk-memory -nostdlib \
  -Icores/z80 -Wl,--no-entry,--strip-all,--export=init,--export=tick,--export=registers \
  cores/z80/core.c -o "${1:-public/z80.wasm}"
