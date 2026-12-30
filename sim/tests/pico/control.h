// Same ADC calibration, hysteresis and LCD protocol on both boards.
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
        REG(SIO + (heating ? OUT_SET : OUT_CLR)) = 256;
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
