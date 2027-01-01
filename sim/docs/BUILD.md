# Автономная сборка СИМ

Выполняйте из sim/ в чистом Linux-окружении с GCC, Make, Git, Bash, Node 22, Python 3 и Docker. Сеть нужна для получения зависимостей при сборке.

```sh
bash scripts/engine.sh
npm ci
npm test
docker build -t polden-sim:dev .
docker run --rm -d -p 127.0.0.1:18744:8080 polden-sim:dev
export SIM_URL=http://127.0.0.1:18744
npx playwright install --with-deps chromium firefox
node tests/scenario.mjs
node tests/workshop.mjs
node tests/offline.mjs
```

Первая команда выполняет [репетицию сборки №272](../experiments/ngspice/README.md) и сохраняет локальный комплект .engine. Повторять при изменении рецепта. В образ входят dist, конфигурация nginx и сценарий запуска комплекта. Сервер работает без прав root. Проверка готовности — /healthz. Открыть http://127.0.0.1:18744 на отдельном origin. САПР и её тома не нужны.

Выберите «Файл → Сохранить для офлайн-работы» на localhost или по HTTPS. Кэш приложения не заменяет файл проекта. При смене сборки закройте все вкладки СИМ после загрузки обновления. Полный номер версии кэша зависит от содержимого клиента, моделей, движка и service worker. Для отката запустите прежний образ на том же адресе.

## Ссылка на стартовой странице

Для всей платформы используйте [корневой Compose](../../deploy/README.md). Он задаёт адреса через `SIM_PUBLIC_URL`, `PLATFORM_URL`, `PCB_PUBLIC_URL` и `CAD_PUBLIC_URL`, добавляет переходы к главной и сохраняет раздельные сайты. Для самостоятельного запуска по-прежнему достаточно образа СИМ. Проекты и черновики привязаны к файлам и профилю браузера.

[Интеграционный тест](../tests/platform.mjs) проверяет настроенные приложения в Chromium и Firefox. Для временного стека без данных и аккаунтов выполните из sim/ с установленными браузерами Playwright и доступным дисплеем (в Linux без дисплея добавьте перед node команду xvfb-run -a).

```sh
export CAD_URL=http://127.0.0.1:8086 SIM_URL=http://localhost:18744
export PLATFORM_URL=http://localhost:18743 PCB_PUBLIC_URL=http://localhost:18745
node tests/platform.mjs
node tests/addresses.mjs
```

## Проверка сборки

После запуска временного контейнера и экспорта SIM_URL из первого раздела выполните следующие команды.

```sh
set -e
node experiments/ngspice/resume.cjs
for test in scenario editor resources library access analog amplifier mixed live scope cancel long failure offline update
do
  node "tests/$test.mjs"
done
```

Для независимой сверки усилителя с нативным ngspice 46 выполните `python3 tests/amplifier-reference.py`. [Условия и результаты](AMPLIFIER.md).

Длительные проверки запускаются отдельно. Для измерения PSS нужен Linux и Python с psutil. Монитор читает только дочерние процессы тестового браузера. Примерно каждые 100 мс он измеряет PSS процессов содержимого, отдельно фиксирует пик крупнейшего процесса и пик суммы по всем этим процессам. В сумму могут попасть резервные процессы браузера. Графический процесс и основной процесс браузера в неё не входят.

```sh
node tests/bench.mjs
MEASURE_PSS=1 node tests/long.mjs
node tests/soak.mjs
node tests/soak.mjs --extended
```

На Linux с systemd и cgroup v2 можно ограничить тестовый сеанс четырьмя ядрами и 8 ГиБ без подкачки. Сначала по `lscpu -e=CPU,SOCKET,CORE` выберите четыре разных физических ядра. В примере это CPU 0–3. Запустите команды измерений выше внутри этой оболочки с экспортированным SIM_URL.

```sh
systemd-run --user --scope -p MemoryMax=8G -p MemorySwapMax=0 -p AllowedCPUs=0-3 taskset -c 0-3 bash
```

Перед выходом из оболочки проверьте `memory.peak` и `memory.events` в каталоге `/sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)`. Пик включает Node и браузер. Контейнер статического сервера запускается отдельно.

Сверяйте SHA-256 исходного WASM перед сравнением трасс. При повторном использовании одной .engine сборка клиента не обращается к внешним источникам после установки зависимостей. В отдельном каталоге для контрольных сумм можно выполнить `(cd dist && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) > SHA256SUMS`, затем `(cd dist && sha256sum -c ../SHA256SUMS)`. Не добавляйте манифест внутрь уже проверенной сборки. Это проверка файлов клиента. Для выпуска отдельно проверяются архив образа и пакет исходников.

## Исходный комплект и повторное связывание

Из каталога sim/ в Git выполните `bash scripts/source-kit.sh /tmp/polden-sim-source.tar.gz`. Скрипт читает только зафиксированный HEAD, выгружает указанную в рецепте ревизию EasyEDA, добавляет оригинальный архив ngspice 46, emsdk, обёртку, исходные пакеты Zod и avr8js и лицензии. Целостность обоих пакетов проверяется по package-lock.json. При передаче архива сохраните его контрольную сумму отдельно. Скрипт не публикует файлы.

Для сверки распакуйте архив в пустой каталог. Из каталога polden-sim/sim/ выполните команды ниже. Средства сборки emsdk и пакеты npm при первой установке потребуют сети. Сам сервер приложения после сборки работает без неё.

```sh
sha256sum -c SHA256SUMS
cat REVISION
bash scripts/engine.sh
node scripts/check-engine.cjs
npm ci
npm test
docker build -t polden-sim:local .
```

При наличии vendor/engine скрипт использует его вместо загрузки репозитория обёртки. Оригинальный архив находится в vendor/engine/third_party/ngspice-46.tar.gz. Для повторного связывания с изменённой библиотекой распакуйте его и внесите изменения, например в ngspice-46/src/frontend/numparam/. Упакуйте дерево с тем же верхним каталогом ngspice-46 и замените архив в собственной рабочей копии. Сверьте новый SHA-256 и обновите ожидаемое значение в experiments/ngspice/build.sh. Для изменения обёртки правьте vendor/engine/wasm-build/sharedspice-wrapper/. Повторите сборку движка и клиента. Сборка заново создаёт libngspice.a, связывает её с обёрткой и встраивает analog.cm и digital.cm в /usr/lib/ngspice. Остальные модули из эксперимента не поставляются. Не переносите прежние файлы .engine или dist в исходный комплект.

Файлы NOTICE.txt, LICENSE.txt, NGSPICE-AUTHORS.txt, NGSPICE-COPYING.txt, SPARSE-LICENSE.txt, Wrapper-LICENSE.txt, EMSCRIPTEN-LICENSE.txt, ZOD-LICENSE.txt и AVR8JS-LICENSE.txt находятся в корне собранного сайта. Серверный базовый образ указан по digest в Dockerfile. REVISION и SHA256SUMS относятся к исходному комплекту. Контрольную сумму нового WASM вычисляйте отдельно. Его содержимое может зависеть от пути сборки.

## Выпуск СИМ

1. Согласуйте версию в package.json, package-lock.json и compose.yaml. Дождитесь успешных проверок всех четырёх приложений для коммита в main. Создайте на нём тег `sim-vX.Y.Z`. Теги `v*` относятся к САПР. Git-тег `latest` принадлежит платформе.
2. Дождитесь завершения Polden SIM на теге. В артефакте `sim-release` находятся проверенный образ Linux amd64, сайт, IMAGE-ID и CLIENT.sha256. Задача publish-sim сверяет коммит с main, отправляет только версионный образ СИМ в GHCR и сверяет его ID после загрузки.
3. Дождитесь [публикации комплекта](../../deploy/README.md#как-выпускается-комплект). Общий workflow проверяет четыре приложения вместе, создаёт GitHub Release платформы, прикладывает образы, исходники, сайт, схемы, лицензии и документы. После загрузки он повторно скачивает комплект и сверяет SHA256SUMS.
4. Проверьте запуск из архива в чистом профиле браузера. Сверьте GitHub Latest, коммиты тега комплекта, Git-тега latest и ветки platform-stable, четыре версии в Compose и идентификаторы образов в реестре и архивах.

Проверка [пользовательской прошивки, дисплея и ручной разводки](DEVICE.md#точность-и-повтор-проверки) использует локальные avr-gcc и simavr. Для обычной установки они не требуются.

## Z80 в рабочей версии

Готовый public/z80.wasm входит в исходное дерево. Обычная сборка и запуск без сети не требуют загрузки ядра. [Исходный заголовок chips](../cores/z80/z80.h) взят без изменений из [ревизии 7ef8776](https://github.com/floooh/chips/blob/7ef8776f637a6424ac615da64de6b968b06de791/chips/z80.h). Лицензия находится в CHIPS-LICENSE.txt. Для автономной сборки [обёртки](../cores/z80/core.c) используются Clang с целью wasm32 и LLD. Для эталонной проверки требуются z80asm и libz80ex-dev. Z80Ex запускается отдельно от приложения.

Из каталога sim после npm test выполните следующие команды для сравнения пересобранного ядра с эталоном и проверки работающего стенда.

```sh
bash scripts/build-z80.sh /tmp/z80.wasm
gcc tests/z80/reference.c -lz80ex -o /tmp/z80-reference
Z80_WASM=/tmp/z80.wasm Z80_REFERENCE=/tmp/z80-reference node --test tests/z80.test.mjs
z80asm -o /tmp/monitor.bin tests/z80/monitor.asm
SIM_URL=http://127.0.0.1:18744 Z80_MONITOR=/tmp/monitor.bin node tests/z80.mjs
SIM_URL=http://127.0.0.1:18744 Z80_MONITOR=/tmp/monitor.bin node tests/pin-board.mjs
SIM_URL=http://127.0.0.1:18744 node tests/parts.mjs
SIM_URL=http://127.0.0.1:18744 node tests/ttl.mjs
SIM_URL=http://127.0.0.1:18744 node tests/rgb.mjs
z80asm -o /tmp/ports.bin tests/z80/ports.asm
Z80_PORTS=/tmp/ports.bin node --test tests/ports.test.mjs
SIM_URL=http://127.0.0.1:18744 node tests/ports.mjs
z80asm -o /tmp/screen.bin tests/z80/screen.asm
Z80_SCREEN=/tmp/screen.bin node --test tests/screen.test.mjs
SIM_URL=http://127.0.0.1:18744 node tests/screen.mjs
z80asm -o /tmp/banks.bin tests/z80/banks.asm
Z80_BANKS=/tmp/banks.bin node --test tests/banks.test.mjs
SIM_URL=http://127.0.0.1:18744 node tests/banks.mjs
SIM_URL=http://127.0.0.1:18744 node tests/semiconductors.mjs
```

Без аргумента scripts/build-z80.sh заменяет public/z80.wasm, после чего нужно заново собрать клиент. Переменная CLANG выбирает компилятор. Локально проверена пересборка с Clang 17 и LLD 17. Версии инструментов могут повлиять на двоичный результат.
