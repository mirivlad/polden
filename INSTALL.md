# Установка и обновление

Корневой [compose.yaml](compose.yaml) разворачивает главную страницу, САПР, СИМ и ПП из двух версионных образов Linux amd64. В каталоге с этим файлом выполните

```sh
docker compose up -d --wait
```

Откройте <http://localhost:18744/platform/>. САПР доступна на <http://127.0.0.1:8086/>, СИМ на <http://localhost:18744/>, ПП на <http://localhost:18744/pcb.html>. Для отдельных сайтов задайте [адреса и маршруты прокси](deploy/README.md#внешний-nginx) без правки Compose.

После публикации первого комплекта используйте в Arcane Git Sync репозиторий `https://github.com/mirivlad/polden.git`, ветку `platform-stable`, путь `compose.yaml` и политику Always. Для обновления выберите Sync Now. Git-тег `latest` указывает на тот же проверенный комплект. При переходе со старой САПР сохраните имя Compose-проекта, настройки и том `<project>_polden-projects`. Уберите явную фиксацию старого образа, чтобы получать обновления обоих приложений.

[Полная инструкция по установке, обновлению, резервному копированию и откату](deploy/README.md)

## Самостоятельные приложения

```sh
# Только САПР
docker run --rm -p 127.0.0.1:8086:8080 ghcr.io/mirivlad/polden:v0.11.0

# Только СИМ
docker run --rm -p 127.0.0.1:18744:8080 ghcr.io/mirivlad/polden-sim:v1.35.0
```

Прежний путь `webcad/compose.yaml` для САПР сохранён. Для СИМ используйте `sim/compose.yaml` из опубликованного тега `sim-vX.Y.Z`.

Для отдельного контейнера `./update-web.sh` скачивает указанный тег, проверяет запуск и восстанавливает прежний контейнер при сбое. Чтобы сменить версию или порт, укажите `POLDEN_IMAGE` и `POLDEN_PORT`. Имя контейнера задаётся через `POLDEN_CONTAINER`. Контейнером Compose управляйте через тот же Compose-проект.

Сохранённые `.fshape` принадлежат пользователю и находятся вне контейнера. После обновления приложения дождитесь завершения обновления офлайн-кэша, прежде чем отключать сеть. Браузер может очистить свой кэш и импортированные локальные шрифты. Храните исходные файлы отдельно.

[Личные проекты](cad/docs/POLDEN_PROJECTS.md) включаются через Compose с постоянным томом. В руководстве описаны локальный доступ, резервное копирование, восстановление и офлайн-черновики.

[Аккаунты и режимы регистрации](cad/docs/POLDEN_ACCOUNTS.md) используют тот же образ и том. В руководстве приведены настройки Compose, HTTPS, SMTP и первичного администратора.

## Installation

Run `docker compose up -d --wait` in the repository root for the platform on Linux amd64. Open <http://localhost:18744/platform/>. After the first platform publication, track the `platform-stable` branch in Arcane Git Sync or `refs/tags/latest` in Portainer. Use the root `compose.yaml`. Keep your project name, site origins, environment and CAD volume. Run `git pull --ff-only && docker compose up -d --pull always --wait` on that branch to update. [Deployment guide](deploy/README.md).

Download `polden-linux-amd64.tar.gz` and `SHA256SUMS` from the [release](https://github.com/mirivlad/polden/releases/tag/platform-v0.11.0-sim-v1.35.0) to install from a file. Then run:

```sh
sha256sum -c SHA256SUMS
docker load -i polden-linux-amd64.tar.gz
docker run --pull=never --rm -p 127.0.0.1:8086:8080 ghcr.io/mirivlad/polden:v0.11.0
```

Build from a clean checkout / сборка из чистого клона:

```sh
git clone https://github.com/mirivlad/polden.git
cd polden
git checkout v0.11.0
docker build -f deploy/Dockerfile -t polden:local .
docker run --rm -p 127.0.0.1:8086:8080 polden:local
```
