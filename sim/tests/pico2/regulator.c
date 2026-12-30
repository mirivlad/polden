// RP2350, direct SRAM entry. Machine-mode timer at 1 MHz.
#define REG(x) (*(volatile unsigned *)(x))
#define ADC 0x400a0000
#define SIO 0xd0000000
#define UART 0x40070000
#define OUT_SET 0x18
#define OUT_CLR 0x20
#define CMP REG(SIO + 0x1b8)
#define CMPH REG(SIO + 0x1bc)
static volatile unsigned elapsed;
__attribute__((interrupt("machine"),aligned(4))) static void timer_irq(void) {
    CMPH = ~0u;
    elapsed = 1;
}
static void delay(unsigned us) {
    elapsed = 0;
    unsigned lo = REG(SIO + 0x1b0);
    unsigned hi = REG(SIO + 0x1b4);
    CMP = ~0u;
    CMPH = hi + (lo + us < lo);
    CMP = lo + us;
    while (!elapsed) __asm volatile("wfi" ::: "memory");
}
static void pulse(unsigned value) {
    REG(SIO + OUT_CLR) = 0x7c;
    REG(SIO + OUT_SET) = value << 2;
    REG(SIO + OUT_SET) = 128;
    delay(4);
    REG(SIO + OUT_CLR) = 128;
    delay(4);
}
static void send(unsigned rs, unsigned byte) {
    pulse(rs | (byte >> 4));
    pulse(rs | (byte & 15));
    delay(50);
}
static void line(unsigned address, const char *s) {
    send(0, address);
    while (*s) send(16, *s++);
}

__attribute__((naked,section(".entry"))) void start(void) {
    __asm volatile("li sp,0x20082000; j main");
}
void main(void) {
    REG(0x40028004) = 2; // GP0 UART0 TX
    REG(UART + 0x24) = 67;
    REG(UART + 0x28) = 52;
    REG(UART + 0x2c) = 0x60;
    REG(UART + 0x30) = 0x101;
    for (unsigned pin = 2; pin <= 10; pin++) {
        REG(0x40028004 + 8 * pin) = 5;
        REG(0x40038004 + 4 * pin) = 0x46;
    }
    REG(SIO + 0x38) = 0x1fc;
    REG(ADC) = 1;
    __asm volatile("csrw mtvec,%0; csrw mie,%1; csrsi mstatus,8"
                   :: "r"(timer_irq), "r"(128) : "memory");
#include "../pico/control.h"
}

void *memcpy(void *dst, const void *src, unsigned n) {
    for (unsigned i = 0; i < n; i++) ((char *)dst)[i] = ((const char *)src)[i];
    return dst;
}
