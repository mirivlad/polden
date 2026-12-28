// chips/z80.h, upstream 7ef8776f637a6424ac615da64de6b968b06de791.
// Each WASM instance is one processor. The board supplies data and INT on every tick.
#define CHIPS_IMPL
#define CHIPS_ASSERT(c) do { if (!(c)) __builtin_trap(); } while (0)
#include "z80.h"

static z80_t cpu;
static uint64_t pins;

void init(void) { pins = z80_init(&cpu); }

uint32_t tick(uint32_t data, int irq) {
    Z80_SET_DATA(pins, data);
    if (irq) pins |= Z80_INT;
    else pins &= ~Z80_INT;
    pins = z80_tick(&cpu, pins);
    // Keep A, D and M1..HALT in their upstream positions. Bit 31 marks an
    // instruction fetch (not a prefix continuation). Bit 30 indicates refresh.
    return (pins & 0x3FFFFFFF) | ((pins & Z80_RFSH) ? 0x40000000u : 0)
        | (z80_opdone(&cpu) ? 0x80000000u : 0);
}

const uint16_t *registers(void) {
    static uint16_t regs[13];
    regs[0] = cpu.af; regs[1] = cpu.bc; regs[2] = cpu.de; regs[3] = cpu.hl;
    regs[4] = cpu.ix; regs[5] = cpu.iy; regs[6] = cpu.sp; regs[7] = cpu.ir;
    regs[8] = cpu.af2; regs[9] = cpu.bc2; regs[10] = cpu.de2; regs[11] = cpu.hl2;
    regs[12] = cpu.im | (cpu.iff1 << 8) | (cpu.iff2 << 9);
    return regs;
}
