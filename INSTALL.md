# Установка и обновление

Для установки выбирайте [опубликованный комплект](https://github.com/mirivlad/polden/releases/latest) и его инструкцию. Приведённые ниже адреса и четыре образа относятся к новой архитектуре. До её выпуска используйте локальную сборку в отдельном проекте.

## Проверка ветки

Для сборки из корня монорепозитория нужны Linux amd64, Docker Compose, Node.js 22 и [зависимости движка СИМ](sim/docs/BUILD.md). Для проверки одной ПП достаточно [собрать только её](pcb/README.md#сборка-и-проверка).

```sh
set -e
docker build -f deploy/Dockerfile -t polden:local .
(cd sim && bash scripts/engine.sh)
for app in pcb platform sim; do
  (cd "$app" && npm ci && npm test && docker build -t "polden-$app:local" .)
done
export POLDEN_IMAGE=polden:local SIM_IMAGE=polden-sim:local
export PCB_IMAGE=polden-pcb:local PLATFORM_IMAGE=polden-platform:local
docker compose --env-file /dev/null -p polden-check up -d --pull never --wait
```

Используйте свободные порты и новое имя проекта. Откройте <http://localhost:18743/>. САПР доступна на <http://127.0.0.1:8086/>, СИМ на <http://localhost:18744/>, ПП на <http://localhost:18745/>. Сохранены адреса СИМ `/pcb.html` и `/platform/`. Остановите временный стенд командой `docker compose --env-file /dev/null -p polden-check down`. Для перехода на опубликованный комплект уберите локальные переменные образов.

## Обновление комплекта

В Arcane Git Sync укажите `https://github.com/mirivlad/polden.git`, `platform-stable`, `compose.yaml`, Pull, Always, без Sync Files. После настройки адресов обновление выполняется командой **Sync Now**. Git-тег `latest` указывает на тот же проверенный комплект. Сохраните имя проекта и том `<project>_polden-projects`.

[Смена адресов и откат](deploy/MIGRATION.md) · [Установка и резервное копирование](deploy/README.md)

## Самостоятельные приложения

Из корня монорепозитория после сборки выполните одну из команд. Для версионного образа подставьте имя из опубликованного Compose вместо локального.

```sh
docker run --rm -p 127.0.0.1:8086:8080 polden:local
docker run --rm -p 127.0.0.1:18744:8080 polden-sim:local
docker run --rm -p 127.0.0.1:18745:8080 polden-pcb:local
docker run --rm -p 127.0.0.1:18743:8080 polden-platform:local
```

Для отдельного развёртывания есть `webcad/compose.yaml`, `sim/compose.yaml`, `pcb/compose.yaml` и `platform/compose.yaml`. Проверьте привязку портов. В отдельных файлах статических приложений по умолчанию слушаются все интерфейсы.

Для отдельного контейнера САПР `./update-web.sh` скачивает указанный тег, проверяет запуск и восстанавливает прежний контейнер при сбое. Чтобы сменить версию или порт, укажите `POLDEN_IMAGE` и `POLDEN_PORT`. Имя контейнера задаётся через `POLDEN_CONTAINER`. Контейнером Compose управляйте через тот же Compose-проект.

Сохранённые `.fshape` принадлежат пользователю и находятся вне контейнера. После обновления приложения дождитесь завершения обновления офлайн-кэша, прежде чем отключать сеть. Браузер может очистить свой кэш и импортированные локальные шрифты. Храните исходные файлы отдельно.

[Личные проекты](cad/docs/POLDEN_PROJECTS.md) включаются через Compose с постоянным томом. В руководстве описаны локальный доступ, резервное копирование, восстановление и офлайн-черновики.

[Аккаунты и режимы регистрации](cad/docs/POLDEN_ACCOUNTS.md) используют тот же образ и том. В руководстве приведены настройки Compose, HTTPS, SMTP и первичного администратора.

## Installation

Use the [published release](https://github.com/mirivlad/polden/releases/latest) and its matching Compose file. This branch describes four images. For a pre-release build use the [local commands above](#проверка-ветки) on Linux amd64, or build [PCB alone](pcb/README.md#сборка-и-проверка). Open <http://localhost:18743/> for the home page and <http://localhost:18745/> for PCB.

Track `platform-stable` in Arcane Git Sync or `refs/tags/latest` in Portainer. Keep the existing project name, site origins, environment and CAD volume. Back up the database, export browser drafts and save the old revision before updating. Run `git pull --ff-only && docker compose up -d --pull always --wait` on the stable branch. To roll back, restore the previous Compose revision and environment with the same volume. Keep a separate copy of newer documents. See the [deployment guide](deploy/README.md) and [migration steps](deploy/MIGRATION.md).
