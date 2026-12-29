// The V3 BOM and the user's firmware remain local. These are logic-level
// equivalents of the pull-ups, drive harness and passive links on sheets 3–5.
export const machineLevels = {
  'DOSEN/': 'DOSEN/',
  DD82_5: 'DD77_11',
  'START/': 'GND',
  DD98_1: 'VCC',
  DD98_2: 'VCC',
  'IORQGE0/': 'EXT',
  'IORQGE1/': 'GND',
  'IORQGE2/': 'GND',
  'IORQGE3/': 'GND',
  'IORQGE4/': 'GND',
  KJ_RIGHT: 'KJ_RIGHT',
  KJ_LEFT: 'KJ_LEFT',
  KJ_UP: 'KJ_UP',
  KJ_DOWN: 'KJ_DOWN',
  KJ_BTN1: 'KJ_BTN1',
  KJ_BTN2: 'KJ_BTN2',
  KJ_BTN3: 'KJ_BTN3',
  KJ_D6: 'KJ_D6',
  'F1.75': 'F1.75',
  CLKF: 'CLKF',
  S: 'S',
  'RAWR/': 'RAWR/',
  '+12V': 'VDD',
  'IP/': 'IP/',
  'TRO0/': 'TRO0/',
  'WRPT/': 'WRPT/',
}
export function peripherals(add, power) {
  add('V2', 'V', 2050, 2760, { p: 'VDD', n: 'GND' }).params.value = 12
  add('FLOPPY1', 'FLOPPY', -530, 5080, {
    sel0: 'FDQ13',
    sel1: 'FDQ12',
    sel2: 'FDQ11',
    sel3: 'FDQ10',
    side: 'FDQ9',
    step: 'FDQ6',
    dir: 'FDQ7',
    wg: 'FDQ5',
    wd: 'FDQ4',
    hld: 'FDQ8',
    ip: 'IP/',
    tr00: 'TRO0/',
    wprt: 'WRPT/',
    raw: 'RAWR/',
    rclk: 'S',
    clk: 'CLKF',
  })
  add('KEMP1', 'KEMP', 1350, 5080, {
    right: 'KJ_RIGHT',
    left: 'KJ_LEFT',
    up: 'KJ_UP',
    down: 'KJ_DOWN',
    fire: 'KJ_BTN1',
    fire2: 'KJ_BTN2',
    fire3: 'KJ_BTN3',
    aux: 'KJ_D6',
  })
  add('AUDIO1', 'AUDIO', 1360, 4500, { signal: 'CH_A0' })
  add('AUDIO2', 'AUDIO', 2040, 4500, { signal: 'CH_A1' })
  // Removable NemoBus probe. Capture a read of 9Fh before Kempston,
  // inhibit the downstream IORQ path, and return a fixed signature.
  add('EXT1', 'К555ИД7', 0, 2760, {
    ...power,
    a: 'A0',
    b: 'A1',
    c: 'A5',
    g1: 'A7',
    g2a: 'IORQ/',
    g2b: 'RD/',
    y3: 'EXTCS',
  })
  add('EXT2', 'К555ЛН1', 680, 2760, {
    ...power,
    a1: 'EXTCS',
    y1: 'EXT',
    a2: 'GND',
    a3: 'GND',
    a4: 'GND',
    a5: 'GND',
    a6: 'GND',
  })
  add('EXT3', 'К555АП5', 1360, 2760, {
    ...power,
    oe1: 'EXTCS',
    oe2: 'EXTCS',
    ...Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [
        ['a' + i, 0xc3 & (1 << i) ? 'VCC' : 'GND'],
        ['y' + i, 'D' + i],
      ]).flat(),
    ),
  })
}
export const machinePassport = {
  description:
    'По схеме UR4QBP, V3. Установлены 1 МиБ SRAM и тестовая карта NemoBus на EXT1…3. Развёртка, тактирование и дисководы функциональные.',
  assembly:
    'Питание 5 В и 12 В. JP8 и XP9 разомкнуты, A16…18 ПЗУ в нуле. Выбор звукового генератора через DD20. Для своей прошивки задайте DD36 смещение 0.',
  startup:
    'Включите питание, в привод A вставьте тестовую дискету. Смотрите 8000h. После проверки 64 банков процессор меняет экран по клавише Z.',
  operation:
    'Удерживайте стрелку вправо и кнопку 1. Сравните память с 8008h. Подключены измерители двух выходов A микросхем YM2149F.',
  verification:
    'Проверьте флаг A5 и счётчик кадров. Соедините DD28.1 с землёй и перезапустите. При ошибке банка ожидается EE.',
}
