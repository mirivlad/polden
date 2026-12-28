// ATmega328P, 16 MHz. PB0..PB3 = D4..D7, PB4 = RS, PB5 = E, RW grounded.
#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>

ISR(TIMER1_COMPA_vect) {
    PORTD ^= _BV(PD7);
    UDR0 = 'T';
    TIMSK1 = 0;
}

#include "lcd.h"

int main(void) {
    DDRD = _BV(PD6) | _BV(PD7);
    DDRB = 0x3f;
    UBRR0 = 103;
    UCSR0B = _BV(TXEN0);
    OCR1A = 15999;
    TIMSK1 = _BV(OCIE1A);
    TCCR1B = _BV(WGM12) | _BV(CS10);
    sei();
    init_lcd();
#ifdef FIRST
    line(0x80, "AVR test");
    line(0xc0, "Hello 1602");
    for (;;) {}
#else
    line(0x80, "TEMP: 24.5 C");
    uint8_t last = 2;
    for (;;) {
        uint8_t pressed = !!(PIND & _BV(PD2));
        if (last == pressed) continue;
        last = pressed;
        if (pressed) PORTD |= _BV(PD6);
        else PORTD &= ~_BV(PD6);
        line(0xc0, pressed ? "HEATER: ON " : "HEATER: OFF");
    }
#endif
}
