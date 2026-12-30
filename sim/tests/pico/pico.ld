ENTRY(start)
SECTIONS {
  . = 0x10000000;
  .text : { KEEP(*(.vectors)) *(.text*) *(.rodata*) }
  . = 0x20000000;
  .bss (NOLOAD) : { *(.bss*) }
}
