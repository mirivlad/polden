// Independent trace. Link only this test executable against Z80Ex.
#include <stdio.h>
#include <z80ex/z80ex.h>

static unsigned char mem[65536];
static unsigned cycles;

static Z80EX_BYTE read_memory(Z80EX_CONTEXT *cpu, Z80EX_WORD addr, int fetch, void *ctx) {
    printf("%s %u %u\n", fetch ? "M1" : "RD", addr, mem[addr]);
    return mem[addr];
}
static void write_memory(Z80EX_CONTEXT *cpu, Z80EX_WORD addr, Z80EX_BYTE value, void *ctx) {
    printf("WR %u %u\n", addr, value);
    mem[addr] = value;
}
static Z80EX_BYTE input(Z80EX_CONTEXT *cpu, Z80EX_WORD port, void *ctx) {
    printf("IN %u 66\n", port);
    return 66;
}
static void output(Z80EX_CONTEXT *cpu, Z80EX_WORD port, Z80EX_BYTE value, void *ctx) {
    printf("OUT %u %u\n", port, value);
}
static Z80EX_BYTE vector(Z80EX_CONTEXT *cpu, void *ctx) { return 255; }

int main(void) {
    if (fread(mem, 1, 64, stdin) != 64) return 1;
    Z80EX_CONTEXT *cpu = z80ex_create(read_memory, NULL, write_memory, NULL, input, NULL,
                                      output, NULL, vector, NULL);
    int irq = 1;
    while (cycles < 200 && !z80ex_doing_halt(cpu)) {
        printf("PC %u %u %u\n", cycles, z80ex_get_reg(cpu,regPC), z80ex_get_reg(cpu,regSP));
        do cycles += z80ex_step(cpu); while (z80ex_last_op_type(cpu));
        if (irq && z80ex_int_possible(cpu)) {
            unsigned ack = z80ex_int(cpu);
            printf("INT %u %u\n", cycles, ack);
            cycles += ack;
            irq = 0;
        }
    }
    printf("END %u\n", cycles);
    z80ex_destroy(cpu);
}
