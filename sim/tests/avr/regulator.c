// ATmega328P, 1 MHz. HEAT.TEMP -> PC0, PD6 -> HEAT.EN and LED.
#include <avr/io.h>
#include <avr/interrupt.h>
#include <util/delay.h>
#include "lcd.h"

#ifndef TEMP_CHANNEL
#define TEMP_CHANNEL 0
#endif

static volatile uint8_t ready, heating, fault, target = 30;
static volatile uint16_t tenths;

ISR(ADC_vect) {
    static uint8_t held;
    uint8_t set = PIND & _BV(PD2);
    if (set && !held) target = target == 35 ? 25 : target + 1;
    held = set;

    // 5 V reference, 500 mV zero, 40 mV/K. Round from the centre of the ADC bin.
    uint16_t code = ADC;
    fault = code < 102 || code > 920;
    tenths = fault ? 0 : (code * 1250UL + 1137) / 1024 - 125;
    if (fault || !(PIND & _BV(PD3))) heating = 0;
    else if (tenths <= target * 10 - 5) heating = 1;
    else if (tenths >= target * 10 + 5) heating = 0;

    if (heating) PORTD |= _BV(PD6);
    else PORTD &= ~_BV(PD6);
    ready = 1;
}

int main(void) {
    DDRD = _BV(PD6);
    DDRB = 0x3f;
    init_lcd();
    ADMUX = _BV(REFS0) | TEMP_CHANNEL; // AVCC
    ADCSRA = _BV(ADEN) | _BV(ADIE) | _BV(ADPS1) | _BV(ADPS0);
    sei();
    for (;;) {
        ready = 0;
        ADCSRA |= _BV(ADSC);
        while (!ready) {}
        char top[] = "TEMP: 00.0 C    ";
        top[6] = '0' + tenths / 100;
        top[7] = '0' + tenths / 10 % 10;
        top[9] = '0' + tenths % 10;
        line(0x80, fault ? "SENSOR ERROR    " : top);
        char bottom[] = "SET:30 HEAT:OFF ";
        bottom[4] = '0' + target / 10;
        bottom[5] = '0' + target % 10;
        if (heating) {
            bottom[13] = 'N';
            bottom[14] = ' ';
        }
        line(0xc0, bottom);
        _delay_ms(20);
    }
}
