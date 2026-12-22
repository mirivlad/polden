# Установка и обновление

Образ v0.8.1 собран для Linux `amd64`. Для других платформ доступна сборка из исходников, приведённая ниже. После запуска откройте <http://localhost:8086> и выберите «Полдень-САПР». Для доступа через обратный прокси используйте HTTPS, чтобы браузер мог включить офлайн-кэш. `POLDEN_BIND` задаёт адрес привязки и по умолчанию равен `127.0.0.1`.

```sh
docker run --rm -p 127.0.0.1:8086:8080 ghcr.io/mirivlad/polden:v0.8.1
```

Для Compose используйте `docker compose -f webcad/compose.yaml up -d`. Задайте `POLDEN_IMAGE` с нужным тегом и выполните `docker compose -f webcad/compose.yaml up -d --pull always --wait` для обновления. При использовании образа, загруженного из архива, достаточно `up -d --wait`. Проверка состояния доступна на `/healthz`.

Для отдельного контейнера `./update-web.sh` скачивает указанный тег, проверяет запуск и восстанавливает прежний контейнер при сбое. Чтобы сменить версию или порт, укажите `POLDEN_IMAGE` и `POLDEN_PORT`. Имя контейнера задаётся через `POLDEN_CONTAINER`. Контейнером Compose управляйте через тот же Compose-проект.

Сохранённые `.fshape` принадлежат пользователю и находятся вне контейнера. После обновления приложения дождитесь завершения обновления офлайн-кэша, прежде чем отключать сеть. Браузер может очистить свой кэш и импортированные локальные шрифты. Храните исходные файлы отдельно.

[Личные проекты](cad/docs/POLDEN_PROJECTS.md) включаются через Compose с постоянным томом. В руководстве описаны локальный доступ, резервное копирование, восстановление и офлайн-черновики.

[Аккаунты и режимы регистрации](cad/docs/POLDEN_ACCOUNTS.md) используют тот же образ и том. В руководстве приведены настройки Compose, HTTPS, SMTP и первичного администратора.

## Installation

Start the image with the Docker command above and open <http://localhost:8086>. The prebuilt image targets Linux `amd64`. Compose defaults to the loopback interface and accepts `POLDEN_BIND`, `POLDEN_PORT` and `POLDEN_IMAGE`. For a managed standalone container, `./update-web.sh` pulls the selected image, checks it, and rolls back on a failed start.

Download `polden-linux-amd64.tar.gz` and `SHA256SUMS` from the [release](https://github.com/mirivlad/polden/releases/tag/v0.8.1) to install from a file. Then run:

```sh
sha256sum -c SHA256SUMS
docker load -i polden-linux-amd64.tar.gz
docker run --pull=never --rm -p 127.0.0.1:8086:8080 ghcr.io/mirivlad/polden:v0.8.1
```

Build from a clean checkout / сборка из чистого клона:

```sh
git clone https://github.com/mirivlad/polden.git
cd polden
git checkout v0.8.1
docker build -f webcad/Dockerfile -t polden:local .
docker run --rm -p 127.0.0.1:8086:8080 polden:local
```
