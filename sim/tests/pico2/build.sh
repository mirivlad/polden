#!/bin/sh
set -eu
cd "$(dirname "$0")"
riscv64-unknown-elf-gcc -march=rv32im_zicsr -mabi=ilp32 -msmall-data-limit=0 -Os -ffreestanding -nostdlib -T pico2.ld regulator.c -o "$1.elf"
riscv64-unknown-elf-objcopy -O binary "$1.elf" "$1.bin"
