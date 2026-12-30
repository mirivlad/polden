#!/usr/bin/env bash
# Standalone experiments. The cores are not linked into the browser application.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl --retry 3 -fsSL "https://raw.githubusercontent.com/floooh/chips/7ef8776f637a6424ac615da64de6b968b06de791/chips/m6502.h" -o "$tmp/m6502.h"
for file in i8080.h i8080.c; do
  curl --retry 3 -fsSL "https://raw.githubusercontent.com/superzazu/8080/274ffd700b81baabea99b0963bc1260b67132185/$file" -o "$tmp/$file"
done
(cd "$tmp" && sha256sum -c - <<'HASH'
b3fc32a01f1f7cdc62f919ccba06cc20c2a333e7ca30c38189e31aa65868d46e  m6502.h
aba87f0e380e607b1971943323c96114305b889c1f76c5db303f5262da73db36  i8080.c
f78d7461ae649166b189e869c7cfde08347219bd87fac87ff3c6da6c2f0866f6  i8080.h
HASH
)
cc -O2 -I"$tmp" "$(dirname "$0")/probe.c" "$tmp/i8080.c" -o "$tmp/probe"
"$tmp/probe"

# 1801BM1, CC BY 3.0, https://github.com/1801BM1/vm80a
curl --retry 3 -fsSL "https://raw.githubusercontent.com/1801BM1/vm80a/323535a13340c0211dae44a4b81debec8e61ad05/org/rtl/vm80a.v" -o "$tmp/vm80a.v"
echo "46e4e1def4768ddfa92b5585a0f90b92a77ab55219db42213165af0b7dad807f  $tmp/vm80a.v" | sha256sum -c -
iverilog -g2012 -s probe -o "$tmp/vm80a" "$(dirname "$0")/vm80a-test.v" "$tmp/vm80a.v"
vvp "$tmp/vm80a"
