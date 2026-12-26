# Работа в репозитории «Полдень»

| Область | Исходники и проверки | Публикация |
| --- | --- | --- |
| [САПР](cad/CONTRIBUTING.md) | Внутри `cad/` находятся FreeShape, браузерный клиент, Go-сервер, примеры и тесты. Зависимости описаны в `cad/requirements.txt` и `cad/server/go.mod`. | Действующий [CI](.github/workflows/ci.yml), тег `vX.Y.Z`, образ `ghcr.io/mirivlad/polden` |
| [СИМ](sim/README.md) | [Независимые сборка и проверки](sim/docs/BUILD.md) из каталога `sim/`. | [Отдельный CI](.github/workflows/sim.yml). Тег `sim-vX.Y.Z` запускает проверки и публикацию `ghcr.io/mirivlad/polden-sim:vX.Y.Z` из проверенного архива. [Порядок выпуска](sim/docs/BUILD.md#выпуск-сим). |

Версии инструментов меняются независимо. Версия в `cad/pyproject.toml` относится к унаследованному FreeShape. Для релиза САПР используйте версию из [журнала](cad/CHANGELOG.md). Сохраняйте запуск проверок САПР для main и PR. Тег СИМ не соответствует фильтру `v*`. Выпуски СИМ создавайте с `--latest=false`. GitHub Latest, Git-тег latest и образ polden:latest остаются за САПР.

## Совместимость с v0.8.1 и v0.8.2

Из корня репозитория выполняются прежние команды. Корневой `compose.yaml` — стабильная точка входа развёртывания и Portainer Git Stack; `deploy/` содержит Dockerfile, руководство и проверки, а `webcad/` сохраняет совместимый старый путь и входы САПР. Docker копирует только нужные исходники из `cad/` и корневую лицензию. Файл `cad/LICENSE` дублирует лицензию для автономной нативной упаковки FreeShape.

```sh
bash -n update-web.sh
docker compose -f compose.yaml config --quiet
docker compose -f webcad/compose.yaml config --quiet
bash deploy/test-compose.sh
python3 deploy/test-promotion.py
docker build -f deploy/Dockerfile -t polden:test .
(cd cad/server && go test ./...)
```

[Установка](INSTALL.md), `update-web.sh`, имя Compose-проекта, том, переменные окружения, URL, API и форматы сохраняются. Миграция данных при переносе исходников не требуется. Для локальной разработки выполняйте прежние команды Python и Node из `cad/`. В ссылках на исходники текущей ветки добавьте префикс `cad/`. Для старых тегов используйте документацию соответствующего тега.

Сейчас стартовая страница входит в [клиент САПР](cad/webcad/site/index.html) и использует его сессию. При подключении СИМ достаточно перехода по ссылке на независимо размещённый инструмент. Общий сервер, менеджер пакетов, вход и база данных для этого не нужны.
