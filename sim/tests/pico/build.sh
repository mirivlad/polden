#!/bin/sh
set -eu
cd "$(dirname "$0")"
arm-none-eabi-gcc -mthumb -mcpu=cortex-m0plus -Os -ffreestanding -nostdlib -T pico.ld regulator.c -lgcc -o "$1.elf"
arm-none-eabi-objcopy -O binary "$1.elf" "$1.bin"
