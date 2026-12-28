// PB0..PB3 = D4..D7, PB4 = RS, PB5 = E, RW grounded.
static void pulse(uint8_t value) {
    PORTB = value;
    PORTB |= _BV(PB5);
    _delay_us(1);
    PORTB &= ~_BV(PB5);
    _delay_us(1);
}

static void send(uint8_t rs, uint8_t byte) {
    pulse(rs | (byte >> 4));
    pulse(rs | (byte & 15));
    _delay_us(50);
}

static void line(uint8_t address, const char *s) {
    send(0, address);
    while (*s) send(_BV(PB4), *s++);
}

static void init_lcd(void) {
    _delay_ms(40);
#ifndef BAD_INIT
    pulse(3);
    _delay_ms(5);
    pulse(3);
    _delay_us(150);
    pulse(3);
    _delay_us(150);
    pulse(2);
    _delay_us(50);
#endif
    send(0, 0x28);
    send(0, 0x0c);
    send(0, 1);
    _delay_ms(2);
    send(0, 6);
}
