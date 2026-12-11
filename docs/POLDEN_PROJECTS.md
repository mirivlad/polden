# Личные проекты

Команда «Личные проекты…» в меню «Документ» сохраняет текущую модель в папку. Следующие сохранения добавляют версии. Можно открыть раннюю версию, скачать её `.fshape`, перенести проект в корзину и восстановить его. Вычисление геометрии и работа с локальными файлами выполняются в браузере.

## Запуск

Соберите образ из текущих исходников и сохраните настройки запуска в локальном файле. Откройте `http://127.0.0.1:8086` и выберите «Документ» → «Личные проекты…».

```sh
docker build -f webcad/Dockerfile -t polden:local-projects .
settings="${XDG_CONFIG_HOME:-$HOME/.config}/polden/projects.env"
install -d -m 700 "$(dirname "$settings")"
(umask 077; set -C; printf 'POLDEN_IMAGE=polden:local-projects\nREGISTRATION_MODE=disabled\nPOLDEN_DATA_DIR=/data\nPOLDEN_OWNER_ORIGIN=http://127.0.0.1:8086\n' > "$settings")
docker compose --env-file "$settings" -p polden-projects -f webcad/compose.yaml up -d --wait
```

При повторном запуске используйте тот же файл настроек, имя Compose-проекта и том. Для обновления личных проектов выполните `up` с новым образом через тот же Compose-проект. Команда `docker compose down -v` удаляет том вместе с проектами.

## Граница доступа

`REGISTRATION_MODE=disabled` открывает единственное локальное хранилище без регистрации и входа. Любой процесс с доступом к локальному порту может прочитать и изменить проекты. Используйте режим на доверенном компьютере. API проверяет точный `Host`, отклоняет запросы от других сайтов и требует совпадения `Origin` для записи. Ответы API исключены из офлайн-кэша.

Compose публикует порт на `127.0.0.1` по умолчанию. При включённых проектах сервер проверяет локальность `POLDEN_BIND` и адреса владельца, размещение базы вне каталога статических файлов и режим регистрации до открытия базы. При ручном `docker run` укажите одинаковый локальный адрес в `-p` и `POLDEN_BIND`. Публикацией порта управляет сам Docker. Оставляйте режим в доверенной сети контейнеров и без публичного обратного прокси. Храните резервные копии в доступе владельца.

Для изоляции порта в общей локальной сети используйте Docker Engine 28.0 или новее. В более ранних версиях опубликованный на loopback порт могли открыть соседние компьютеры в том же сетевом сегменте. [Документация Docker](https://docs.docker.com/engine/network/port-publishing/#publishing-ports)

## Резервная копия и восстановление

Создайте согласованный снимок работающей базы и скопируйте его с контейнера. Перенос в новый том принимает файл на стандартном вводе. Восстановление прекращается, если целевая база уже существует.

```sh
backup="polden-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
docker compose --env-file "$settings" -p polden-projects -f webcad/compose.yaml exec -T polden polden backup "/tmp/$backup"
(umask 077; docker compose --env-file "$settings" -p polden-projects -f webcad/compose.yaml cp "polden:/tmp/$backup" "./$backup")
docker volume create polden-projects-restored
docker run --rm -i -e POLDEN_DATA_DIR=/data -v polden-projects-restored:/data polden:local-projects restore - < "$backup"
docker run -d --name polden-projects-restored -p 127.0.0.1:8087:8080 --env-file "$settings" \
  -e POLDEN_BIND=127.0.0.1 -e POLDEN_OWNER_ORIGIN=http://127.0.0.1:8087 -v polden-projects-restored:/data polden:local-projects
```

Откройте восстановленные проекты на `http://127.0.0.1:8087`. Для последующих восстановлений выберите имя нового тома.

## Хранилище

Go позволяет собрать раздачу редактора и API в один бинарник. Для хранилища одного владельца SQLite даёт транзакции, согласованные снимки и один файл в постоянном томе. Миграция создаёт схему в транзакции. Сохранение версии сохраняет исходные байты `.fshape` и обновляет историю атомарно. Резервная копия создаётся через `VACUUM INTO`. [Драйвер SQLite для Go](https://pkg.go.dev/modernc.org/sqlite@v1.50.1) · [Снимки базы SQLite](https://www.sqlite.org/lang_vacuum.html)
