"""Replay observed ADC and switch inputs on Unicorn, substituting only MMIO and elapsed time."""
import base64
import json
import sys
import unicorn as u
from unicorn.arm_const import UC_ARM_REG_SP

rows = json.load(sys.stdin)
assert len(rows) >= 100 and {r[2] for r in rows} == set("+-!")
image = (open(sys.argv[1], 'rb').read() if len(sys.argv) > 1 else
         base64.b64decode(json.load(open('Examples/pico.psim'))['resources'][0]['data']))
cpu = u.Uc(u.UC_ARCH_ARM, u.UC_MODE_THUMB | u.UC_MODE_MCLASS)
for addr, size in [(0x10000000, 0x10000), (0x20000000, 0x42000), (0x40000000, 0x60000),
                   (0xd0000000, 0x1000), (0xe000e000, 0x1000)]:
    cpu.mem_map(addr, size)
cpu.mem_write(0x10000000, image)
cpu.reg_write(UC_ARM_REG_SP, int.from_bytes(image[:4], 'little'))
output = []
led = 0


def mmio(cpu, access, addr, size, value, data):
    global led
    if access == u.UC_MEM_READ:
        code, enable = rows[len(output)][:2]
        inputs = {0x4004c000: 257, 0x4004c004: code, 0xd0000004: enable << 10}
        if addr in inputs:
            cpu.mem_write(addr, inputs[addr].to_bytes(4, 'little'))
    elif addr == 0x40054010:
        # TIMER_IRQ_0 sets elapsed, the only BSS variable.
        cpu.mem_write(0x20000000, bytes([1, 0, 0, 0]))
    elif addr in (0xd0000014, 0xd0000018) and value & 256:
        led = int(addr == 0xd0000014)
    elif addr == 0x40034000:
        output.append([chr(value), led])
        if len(output) == len(rows):
            cpu.emu_stop()


cpu.hook_add(u.UC_HOOK_MEM_READ | u.UC_HOOK_MEM_WRITE, mmio, begin=0x40000000, end=0xd0000028)
cpu.emu_start(int.from_bytes(image[4:8], 'little'), 0, count=2000000)
assert output == [r[2:] for r in rows], output[:5]
print(len(output), 'UART and GP8 samples match on Unicorn')
