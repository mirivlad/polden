#!/usr/bin/env bash
# Only compile the checked-in reference circuit. Project files never enter this path.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
yosys -V
verilator --version
yosys -q -p "read_verilog counter.v; prep -top counter; write_json \"$tmp/network.json\""
verilator --cc counter.v --top-module counter --exe "$PWD/reference.cpp" --build --Mdir "$tmp/obj"
node compare.mjs "$tmp/network.json" "$tmp/obj/Vcounter"
