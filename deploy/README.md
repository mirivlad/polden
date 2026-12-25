# Развёртывание Полдня

Корневой [compose.yaml](../compose.yaml) — стабильная точка входа для Docker Compose и Portainer Git Stack. По умолчанию он использует `ghcr.io/mirivlad/polden:latest`, который CI обновляет только после успешной проверки опубликованного стабильного релиза. Для закреплённой версии задайте `POLDEN_IMAGE=ghcr.io/mirivlad/polden:v0.8.2` (или другой явный тег).

Для сборки из исходников используйте [deploy/Dockerfile](Dockerfile) из корня репозитория. Файл [webcad/Dockerfile](../webcad/Dockerfile) и [webcad/compose.yaml](../webcad/compose.yaml) сохранены как совместимый старый путь; новые установки должны использовать корневой `compose.yaml`.

Тег `v0.8.1` не содержит корневой `compose.yaml`: для Portainer Git Stack нужен следующий стабильный выпуск `v0.8.2` или новее после его согласования и публикации.

## Portainer Git Stack

Создайте стек из репозитория со следующими параметрами:

| Поле | Значение |
| --- | --- |
| Repository URL | `https://github.com/mirivlad/polden` |
| Reference | `refs/tags/latest` |
| Compose path | `compose.yaml` |
| Stack / project name | постоянное имя, например `polden` |

`refs/tags/latest` указывает на коммит последнего проверенного стабильного релиза, а не на `main` или предварительную сборку. При обновлении стека заново скачайте образ (`latest`), иначе Portainer может пересоздать контейнер из локальной копии. Удобный эквивалент в командной строке:

```sh
POLDEN_IMAGE=ghcr.io/mirivlad/polden:latest docker compose -p polden -f compose.yaml pull polden
POLDEN_IMAGE=ghcr.io/mirivlad/polden:latest docker compose -p polden -f compose.yaml up -d --wait
```

Не меняйте имя стека/Compose-проекта при обновлении: от него зависит имя тома `<project>_polden-projects`. Том примонтирован в `/data` и хранит базу аккаунтов, папки, проекты и версии. Команда `docker compose down -v` удаляет том вместе с данными. Для резервной копии и восстановления используйте [руководство по проектам](../cad/docs/POLDEN_PROJECTS.md).

## Переменные стека

Все переменные необязательны; значения по умолчанию рассчитаны на локальный запуск без публикации в сеть.

| Переменная | Назначение |
| --- | --- |
| `POLDEN_IMAGE` | Явный образ вместо `ghcr.io/mirivlad/polden:latest`. |
| `POLDEN_BIND`, `POLDEN_PORT` | Адрес и порт публикации на хосте. По умолчанию `127.0.0.1:8086`. |
| `POLDEN_DATA_DIR` | Каталог хранилища внутри контейнера. Для проектов и аккаунтов задайте `/data`. |
| `REGISTRATION_MODE`, `REGISTRATION_APPROVAL` | Режим аккаунтов `disabled`, `open`, `approval`, `closed` и правило одобрения для `approval`. |
| `POLDEN_PUBLIC_URL` | Точный публичный HTTPS-origin, например `https://cad.example.org`, без пути. При включённых аккаунтах обязателен; при пустом режиме включает `closed`. |
| `POLDEN_OWNER_ORIGIN` | Точный локальный origin для режима `disabled`. Не задавайте вместе с `POLDEN_PUBLIC_URL`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Почта для подтверждения регистрации и восстановления пароля. |

Храните `SMTP_PASSWORD` и другие секреты в секретах Portainer или локальном файле с правами `0600`, а не в репозитории.

## HTTPS и аккаунты

Контейнер слушает HTTP внутри частной сети Docker, а Compose публикует порт только на `127.0.0.1`. Для сетевого доступа поставьте обратный прокси с доверенным HTTPS-сертификатом и передавайте исходный `Host`. Например, Caddy на том же хосте:

```caddyfile
cad.example.org {
    reverse_proxy 127.0.0.1:8086
}
```

Для стека с аккаунтами задайте:

```dotenv
REGISTRATION_MODE=closed
POLDEN_DATA_DIR=/data
POLDEN_PUBLIC_URL=https://cad.example.org
POLDEN_BIND=127.0.0.1
POLDEN_PORT=8086
```

При `POLDEN_PUBLIC_URL` и пустом `REGISTRATION_MODE` используется `closed`. Не публикуйте порт на внешний интерфейс и не используйте `POLDEN_BIND=0.0.0.0`: сервер требует loopback-привязку для проектов и аккаунтов, а публичный доступ должен идти только через HTTPS-прокси. Подробнее о режимах, SMTP и первом администраторе — в [руководстве по аккаунтам](../cad/docs/POLDEN_ACCOUNTS.md).

Создайте первого администратора в томе стека:

```sh
read -rs -p 'Пароль администратора: ' polden_admin_password
printf '\n'
printf '%s\n' "$polden_admin_password" |
  docker compose -p polden -f compose.yaml exec -T polden polden bootstrap-admin admin@example.org
unset polden_admin_password
```

## Обновление и совместимость

- CI публикует версионный образ `vX.Y.Z`, проверяет его загрузкой и запуском, затем обновляет GHCR `:latest` и Git-тег `refs/tags/latest` только для стабильного релиза с максимальной версией. Более старый релиз не может откатить `latest`. Для повторного запуска откройте запуск workflow для тега релиза и выберите Re-run failed jobs или Re-run all jobs: уже опубликованный версионный образ не перезаписывается, а `latest` обновляется идемпотентно. Для работы задачи нужны право `contents: write` у `GITHUB_TOKEN` и правило тегов, разрешающее обновление `refs/tags/latest`.
- Старые версионные теги и образы не переписываются. Для отката приложения временно закрепите `POLDEN_IMAGE` на нужном версионном теге при сохранении того же тома.
- Старый `webcad/compose.yaml` остаётся рабочим с прежним именем тома `polden-projects`. При переходе на корневой `compose.yaml` сохраните то же имя Compose-проекта: `-p <прежнее имя>` или `COMPOSE_PROJECT_NAME`. Если раньше запускали `docker compose -f webcad/compose.yaml` без `-p`, прежним именем проекта было `webcad`; проверьте том командой `docker volume ls`.
- Образ `v0.8.1` не содержит корневого Compose-файла, но данные тома и API совместимы; после выпуска `v0.8.2` обновление на него не требует миграции аккаунтов и проектов.

## Проверка

```sh
bash -n update-web.sh
bash -n deploy/test-compose.sh
docker compose -f compose.yaml config --quiet
docker compose -f webcad/compose.yaml config --quiet
cmp deploy/Dockerfile webcad/Dockerfile
docker build -f deploy/Dockerfile -t polden:test .
POLDEN_TEST_IMAGE=polden:test bash deploy/test-compose.sh
```

`deploy/test-compose.sh` проверяет образ по умолчанию и переопределение `POLDEN_IMAGE`, совместимость старого пути, сохранение тома при пересоздании и запуск в режиме аккаунтов.
