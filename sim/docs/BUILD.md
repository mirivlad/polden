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
node tests/offline.mjs
```

Первая команда выполняет [репетицию сборки №272](../experiments/ngspice/README.md) и сохраняет локальный комплект .engine. Повторять при изменении рецепта. В образ входит только dist и конфигурация nginx. Сервер работает без прав root. Проверка готовности — /healthz. Открыть http://127.0.0.1:18744 на отдельном origin. САПР и её тома не нужны.

Выберите «Файл → Сохранить для офлайн-работы» на localhost или по HTTPS. Кэш приложения не заменяет файл проекта. При смене сборки закройте все вкладки СИМ после загрузки обновления. Полный номер версии кэша зависит от содержимого клиента, моделей, движка и service worker. Для отката запустите прежний образ на том же адресе.
