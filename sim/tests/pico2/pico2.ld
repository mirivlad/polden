ENTRY(start)
SECTIONS {
  . = 0x20000000;
  .text : { KEEP(*(.entry)) *(.text*) *(.rodata*) *(.srodata*) }
  .data : { *(.data*) *(.sdata*) }
  .bss 0x20081000 (NOLOAD) : { *(.bss*) *(.sbss*) }
}
