// Independent simavr reference for the first timer interrupt and USART transmit.
#include <stdio.h>
#include <sim_avr.h>
#include <sim_elf.h>
#include <avr_ioport.h>
#include <avr_uart.h>

static void trace(struct avr_irq_t *irq, uint32_t value, void *data) {
    avr_t *cpu = data;
    printf("%llu %s %u\n", (unsigned long long)cpu->cycle, irq->name, value);
}

int main(int argc, char **argv) {
    elf_firmware_t fw = {0};
    if (argc != 2 || elf_read_firmware(argv[1], &fw)) return 1;
    avr_t *cpu = avr_make_mcu_by_name("atmega328p");
    avr_init(cpu);
    cpu->frequency = 16000000;
    avr_load_firmware(cpu, &fw);
    avr_irq_register_notify(avr_io_getirq(cpu, AVR_IOCTL_IOPORT_GETIRQ('D'), 7), trace, cpu);
    avr_irq_register_notify(avr_io_getirq(cpu, AVR_IOCTL_UART_GETIRQ('0'), UART_IRQ_OUTPUT), trace, cpu);
    while (cpu->cycle < 50000)
        if (avr_run(cpu) == cpu_Crashed || cpu->state == cpu_Done) return 1;
    avr_terminate(cpu);
    return 0;
}
