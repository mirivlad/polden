# Личные проекты

Команда «Личные проекты…» в меню «Документ» сохраняет текущую модель в папку. Следующие сохранения добавляют версии. Можно открыть раннюю версию, скачать её `.fshape`, перенести проект в корзину и восстановить его. Вычисление геометрии и работа с локальными файлами выполняются в браузере.

## Запуск

Соберите образ из текущих исходников. Сохраните локальные настройки и случайный ключ в файле с правами владельца. Откройте `http://127.0.0.1:8086` и введите значение `POLDEN_OWNER_TOKEN` в окне личных проектов.

```sh
docker build -f webcad/Dockerfile -t polden:local-projects .
settings="${XDG_CONFIG_HOME:-$HOME/.config}/polden/projects.env"
install -d -m 700 "$(dirname "$settings")"
(umask 077; set -C; printf 'POLDEN_IMAGE=polden:local-projects\nPOLDEN_DATA_DIR=/data\nPOLDEN_OWNER_ORIGIN=http://127.0.0.1:8086\nPOLDEN_OWNER_TOKEN=%s\n' "$(openssl rand -hex 32)" > "$settings")
docker compose --env-file "$settings" -p polden-projects -f webcad/compose.yaml up -d --wait
```

При повторном запуске используйте тот же файл настроек, имя Compose-проекта и том. Для обновления личных проектов выполните `up` с новым образом через тот же Compose-проект. Команда `docker compose down -v` удаляет том вместе с проектами.

## Граница доступа

`REGISTRATION_MODE=disabled` означает доступ к единственному локальному хранилищу по ключу владельца. Приложение хранит введённый ключ в памяти вкладки до выхода или перезагрузки. API проверяет ключ, точный `Host` и `Origin` браузера. Ответы API исключены из офлайн-кэша.

Compose публикует порт на `127.0.0.1` по умолчанию. При включённых проектах сервер отклоняет нелокальный `POLDEN_BIND`, нелокальный адрес владельца, отсутствующий ключ, размещение базы в каталоге статических файлов и неподдерживаемый режим регистрации до открытия базы. При ручном `docker run` укажите loopback в `-p`. Docker задаёт публикацию порта снаружи контейнера, а ключ защищает данные на уровне HTTP. Администраторы Docker могут читать окружение контейнера и том. Храните ключ и резервные копии в доступе владельца.

## Резервная копия и восстановление

Создайте согласованный снимок работающей базы и скопируйте его с контейнера. Перенос в новый том принимает файл на стандартном вводе. Восстановление прекращается, если целевая база уже существует.

```sh
backup="polden-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
docker compose --env-file "$settings" -p polden-projects -f webcad/compose.yaml exec -T polden polden backup "/tmp/$backup"
(umask 077; docker compose --env-file "$settings" -p polden-projects -f webcad/compose.yaml cp "polden:/tmp/$backup" "./$backup")
docker volume create polden-projects-restored
docker run --rm -i -e POLDEN_DATA_DIR=/data -v polden-projects-restored:/data polden:local-projects restore - < "$backup"
docker run -d --name polden-projects-restored -p 127.0.0.1:8087:8080 --env-file "$settings" \
  -e POLDEN_OWNER_ORIGIN=http://127.0.0.1:8087 -v polden-projects-restored:/data polden:local-projects
```

Откройте восстановленные проекты на `http://127.0.0.1:8087`. Для последующих восстановлений выберите имя нового тома.

## Хранилище

Go позволяет собрать раздачу редактора и API в один бинарник. Для хранилища одного владельца SQLite даёт транзакции, согласованные снимки и один файл в постоянном томе. Миграция создаёт схему в транзакции. Сохранение версии сохраняет исходные байты `.fshape` и обновляет историю атомарно. Резервная копия создаётся через `VACUUM INTO`. [Драйвер SQLite для Go](https://pkg.go.dev/modernc.org/sqlite@v1.50.1) · [Снимки базы SQLite](https://www.sqlite.org/lang_vacuum.html)
