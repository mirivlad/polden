// Standalone feasibility checks, separate from the Z80 runtime.
#include <assert.h>
#include <stdio.h>
#define CHIPS_IMPL
#include "m6502.h"
#include "i8080.h"

static void check_6502(void) {
    // LDA #$FF / CLC / ADC #1 / STA $4000 / NOP
    unsigned char mem[65536] = { [0x200] = 0xa9,0xff,0x18,0x69,1,0x8d,0,0x40,0xea,
                                 [0x4000] = 1, [0xfffd] = 2 };
    const int addresses[] = {0x200,0x201,0x202,0x203,0x203,0x204,0x205,0x206,0x207,0x4000,0x208};
    m6502_t cpu;
    uint64_t pins = m6502_init(&cpu, &(m6502_desc_t){0});
    int index = -1;
    for (int tick = 0; tick < 32; ++tick) {
        pins = m6502_tick(&cpu, pins);
        int addr = M6502_GET_ADDR(pins);
        if (index < 0 && (pins & M6502_SYNC) && addr == 0x200) index = 0;
        if (index >= 0) {
            assert(addr == addresses[index]);
            assert(!!(pins & M6502_RW) == (index != 9));
            assert(!!(pins & M6502_SYNC) == (index == 0 || index == 2 || index == 4 || index == 6 || index == 10));
            if (++index == 11) break;
        }
        if (pins & M6502_RW) { M6502_SET_DATA(pins, mem[addr]); }
        else mem[addr] = M6502_GET_DATA(pins);
    }
    assert(index == 11 && !mem[0x4000] && !m6502_a(&cpu));
    assert((m6502_p(&cpu)&(M6502_CF|M6502_ZF|M6502_NF|M6502_VF)) == (M6502_CF|M6502_ZF));
    puts("6502: 10 clocks, SYNC, R/W, C Z and store OK");
}

static uint8_t ram[65536] = {0x3e,0xff,0xc6,1,0x32,0,0x40,0x3a,0,0x40, [0x4000]=1};
static int pos, mismatches;
static uint8_t read_byte(void *ctx, uint16_t addr) {
    const int expected[] = {0,1,2,3,4,5,6,-1,7,8,9,0x4000};
    assert(pos < 12);
    if (addr != expected[pos]) {
        printf("8080 access %d: expected %04X, got %04X\n", pos, expected[pos], addr);
        mismatches++;
    }
    pos++;
    return ram[addr];
}
static void write_byte(void *ctx, uint16_t addr, uint8_t value) {
    assert(pos == 7 && addr == 0x4000 && value == 0);
    pos++;
    ram[addr] = value;
}
static void check_8080(void) {
    // MVI A,FF / ADI 1 / STA 4000 / LDA 4000
    i8080 cpu;
    i8080_init(&cpu);
    cpu.read_byte = read_byte;
    cpu.write_byte = write_byte;
    const unsigned times[] = {7,14,27,40};
    for (int i=0; i<4; i++) {
        i8080_step(&cpu);
        assert(cpu.cyc == times[i]);
    }
    assert(pos == 12 && !cpu.a && !ram[0x4000]);
    assert(cpu.cf && cpu.zf && cpu.hf && cpu.pf && !cpu.sf);
    puts("8080: 40 clocks, C Z AC P S OK (no individual pin timing)");
    if (mismatches) puts("8080: reject as bus model, address order mismatch");
}

int main(void) {
    check_6502();
    check_8080();
}
