// One RP2350 RISC-V hart in the SRAM boot profile. MMIO is resolved by the wired board.
#include <stdint.h>
extern uint32_t read32(uint32_t address);
extern void write32(uint32_t address, uint32_t value);
#define MINI_RV32_RAM_SIZE (520u * 1024u)
#define MINIRV32_RAM_IMAGE_OFFSET 0x20000000u
#define MINIRV32_MMIO_RANGE(n) ((n) >= 0x40000000u)
#define MINIRV32_HANDLE_MEM_LOAD_CONTROL(a,v) v = read32(a)
#define MINIRV32_HANDLE_MEM_STORE_CONTROL(a,v) write32(a,v)
#define MINIRV32_IMPLEMENTATION
#include "mini-rv32ima.h"

static struct MiniRV32IMAState cpu;
static uint8_t ram[MINI_RV32_RAM_SIZE];

uint8_t *init(void) {
    cpu.pc = MINIRV32_RAM_IMAGE_OFFSET;
    cpu.extraflags = 3;
    cpu.timermatchl = cpu.timermatchh = UINT32_MAX;
    return ram;
}
uint32_t *registers(void) { return cpu.regs; }
uint32_t tick(uint32_t us) {
    MiniRV32IMAStep(&cpu, ram, 0, us, 1);
    return cpu.pc;
}
uint32_t sleeping(void) { return cpu.extraflags & 4; }
uint32_t match_low(void) { return cpu.timermatchl; }
uint32_t match_high(void) { return cpu.timermatchh; }
void set_low(uint32_t value) { cpu.timermatchl = value; }
void set_high(uint32_t value) { cpu.timermatchh = value; }
