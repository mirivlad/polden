// Direct XIP profile, 125 MHz. TIMER_IRQ_0 clocks the control loop and LCD writes.
#define REG(x) (*(volatile unsigned *)(x))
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
    delay(40000);
    pulse(3); delay(5000);
    pulse(3); delay(150);
    pulse(3); delay(150);
    pulse(2); delay(50);
    send(0, 0x28);
    send(0, 0x0c);
    send(0, 1);
    delay(2000);
    send(0, 6);
    unsigned target = 30, held = 0, heating = 0;
    for (;;) {
        REG(ADC) = 5;
        while (!(REG(ADC) & 256)) {}
        unsigned code = REG(ADC + 4);
        unsigned pins = REG(SIO + 4);
        unsigned set = pins & 512;
        if (set && !held) target = target == 35 ? 25 : target + 1;
        held = set;
        unsigned fault = code < 620 || code >= 4095;
        unsigned t = fault ? 0 : (code * 825 + 2460) / 4096 - 125;
        if (fault || !(pins & 1024)) heating = 0;
        else if (t <= target * 10 - 5) heating = 1;
        else if (t >= target * 10 + 5) heating = 0;
        REG(SIO + (heating ? 0x14 : 0x18)) = 256;
        REG(UART) = fault ? '!' : heating ? '+' : '-';
        char top[] = "TEMP: 00.0 C    ";
        top[6] += t / 100;
        top[7] += t / 10 % 10;
        top[9] += t % 10;
        line(0x80, fault ? "SENSOR ERROR    " : top);
        char bottom[] = "SET:00 HEAT:OFF ";
        bottom[4] += target / 10;
        bottom[5] += target % 10;
        if (heating) {
            bottom[13] = 'N';
            bottom[14] = ' ';
        }
        line(0xc0, bottom);
        delay(20000);
    }
}

void *memcpy(void *dst, const void *src, unsigned n) {
    for (unsigned i = 0; i < n; i++) ((char *)dst)[i] = ((const char *)src)[i];
    return dst;
}
