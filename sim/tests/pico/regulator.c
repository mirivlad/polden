// Direct XIP profile, 125 MHz. TIMER_IRQ_0 clocks the control loop and LCD writes.
#define REG(x) (*(volatile unsigned *)(x))
#define OUT_SET 0x14
#define OUT_CLR 0x18
#define TIMER 0x40054000
#define ADC 0x4004c000
#define SIO 0xd0000000
#define UART 0x40034000
static volatile unsigned elapsed;
static void timer_irq(void) {
    REG(TIMER + 0x34) = 1;
    elapsed = 1;
}
void start(void);
__attribute__((section(".vectors"))) const unsigned vectors[17] = {
    0x20042000, (unsigned)start, [16] = (unsigned)timer_irq
};

static void delay(unsigned us) {
    elapsed = 0;
    REG(TIMER + 0x10) = REG(TIMER + 0x28) + us;
    while (!elapsed) __asm volatile("wfi" ::: "memory");
}
static void pulse(unsigned value) {
    REG(SIO + 0x18) = 0x7c;
    REG(SIO + 0x14) = value << 2;
    REG(SIO + 0x14) = 128;
    delay(4);
    REG(SIO + 0x18) = 128;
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

void start(void) {
    REG(0x40014004) = 2; // GP0 UART0 TX
    REG(UART + 0x24) = 67;
    REG(UART + 0x28) = 52;
    REG(UART + 0x2c) = 0x60;
    REG(UART + 0x30) = 0x101;
    for (unsigned pin = 2; pin <= 10; pin++) {
        REG(0x40014004 + 8 * pin) = 5;
        REG(0x4001c004 + 4 * pin) = 0x46;
    }
    REG(SIO + 0x24) = 0x1fc;
    REG(ADC) = 1;
    REG(TIMER + 0x38) = 1;
    REG(0xe000e100) = 1;
    __asm volatile("cpsie i");
#include "control.h"
}

void *memcpy(void *dst, const void *src, unsigned n) {
    for (unsigned i = 0; i < n; i++) ((char *)dst)[i] = ((const char *)src)[i];
    return dst;
}
