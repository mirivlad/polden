# Установка и обновление

Образ v0.8.2 собран для Linux `amd64`. Для других платформ доступна сборка из исходников, приведённая ниже. После запуска откройте <http://localhost:8086> и выберите «Полдень-САПР». Для доступа через обратный прокси используйте HTTPS, чтобы браузер мог включить офлайн-кэш. `POLDEN_BIND` задаёт адрес привязки и по умолчанию равен `127.0.0.1`.

```sh
docker run --rm -p 127.0.0.1:8086:8080 ghcr.io/mirivlad/polden:v0.8.2
```

Стабильная точка входа Compose находится в корне репозитория — [compose.yaml](compose.yaml). Она использует `ghcr.io/mirivlad/polden:latest`; для закреплённой версии задайте `POLDEN_IMAGE`:

```sh
docker compose -f compose.yaml up -d --wait
POLDEN_IMAGE=ghcr.io/mirivlad/polden:v0.8.2 docker compose -f compose.yaml up -d --wait
```

Обновление через тот же Compose-проект: `docker compose -f compose.yaml pull` и `docker compose -f compose.yaml up -d --wait`. При использовании образа, загруженного из архива, достаточно `up -d --wait`. Проверка состояния доступна на `/healthz`. Не меняйте имя Compose-проекта, чтобы сохранить том `<project>_polden-projects`; подробнее о данных и миграции — в [deploy/README.md](deploy/README.md).

Для Portainer Git Stack укажите репозиторий `https://github.com/mirivlad/polden`, ссылку `refs/tags/latest` и путь к Compose-файлу `compose.yaml`. Порядок обновления, HTTPS, аккаунты и сохранение тома описаны в [deploy/README.md](deploy/README.md). Тег `v0.8.1` не содержит корневого `compose.yaml`; готовый Git Stack появится после выпуска `v0.8.2` и обновления `refs/tags/latest`.

Прежний путь `docker compose -f webcad/compose.yaml` сохранён для совместимости существующих установок и использует закреплённый образ v0.8.1. При переходе на корневой файл сохраните прежнее имя Compose-проекта (`-p` или `COMPOSE_PROJECT_NAME`), чтобы открыть существующий том, аккаунты и проекты.

Для отдельного контейнера `./update-web.sh` скачивает указанный тег, проверяет запуск и восстанавливает прежний контейнер при сбое. Чтобы сменить версию или порт, укажите `POLDEN_IMAGE` и `POLDEN_PORT`. Имя контейнера задаётся через `POLDEN_CONTAINER`. Контейнером Compose управляйте через тот же Compose-проект.

Сохранённые `.fshape` принадлежат пользователю и находятся вне контейнера. После обновления приложения дождитесь завершения обновления офлайн-кэша, прежде чем отключать сеть. Браузер может очистить свой кэш и импортированные локальные шрифты. Храните исходные файлы отдельно.

[Личные проекты](cad/docs/POLDEN_PROJECTS.md) включаются через Compose с постоянным томом. В руководстве описаны локальный доступ, резервное копирование, восстановление и офлайн-черновики.

[Аккаунты и режимы регистрации](cad/docs/POLDEN_ACCOUNTS.md) используют тот же образ и том. В руководстве приведены настройки Compose, HTTPS, SMTP и первичного администратора.

## Installation

Start the image with the Docker command above and open <http://localhost:8086>. The prebuilt image targets Linux `amd64`. The root [compose.yaml](compose.yaml) defaults to `ghcr.io/mirivlad/polden:latest` and accepts `POLDEN_IMAGE`, `POLDEN_BIND`, `POLDEN_PORT` and the account variables. For a managed standalone container, `./update-web.sh` pulls the selected image, checks it, and rolls back on a failed start.

For a Portainer Git Stack use `https://github.com/mirivlad/polden`, reference `refs/tags/latest` and Compose path `compose.yaml`; see [deploy/README.md](deploy/README.md). Release `v0.8.1` does not contain the root Compose file. The legacy `webcad/compose.yaml` path remains compatible with existing installations; keep the same Compose project name when migrating.

Download `polden-linux-amd64.tar.gz` and `SHA256SUMS` from the [release](https://github.com/mirivlad/polden/releases/tag/v0.8.2) to install from a file. Then run:

```sh
sha256sum -c SHA256SUMS
docker load -i polden-linux-amd64.tar.gz
docker run --pull=never --rm -p 127.0.0.1:8086:8080 ghcr.io/mirivlad/polden:v0.8.2
```

Build from a clean checkout / сборка из чистого клона:

```sh
git clone https://github.com/mirivlad/polden.git
cd polden
git checkout v0.8.2
docker build -f deploy/Dockerfile -t polden:local .
docker run --rm -p 127.0.0.1:8086:8080 polden:local
```
