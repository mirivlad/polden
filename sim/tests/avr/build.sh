#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
for mode in FIRST SECOND BAD_INIT; do
  avr-gcc -mmcu=atmega328p -DF_CPU=16000000UL -D"$mode" -g -Os thermostat.c -o "$mode.elf"
  avr-objcopy -O ihex -R .eeprom "$mode.elf" "$mode.hex"
done
avr-gcc -mmcu=atmega328p -DF_CPU=1000000UL -g -Os regulator.c -o regulator.elf
avr-objcopy -O ihex -R .eeprom regulator.elf regulator.hex
# Deliberate firmware fault for the debugger test. PC1 is disconnected.
avr-gcc -mmcu=atmega328p -DF_CPU=1000000UL -DTEMP_CHANNEL=1 -g -Os regulator.c -o wrong-input.elf
avr-objcopy -O ihex -R .eeprom wrong-input.elf wrong-input.hex
