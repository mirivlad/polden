#!/usr/bin/env bash
set -Eeuo pipefail

main() {
    local bind port name image backup old_running="" attempt
    bind="${POLDEN_BIND:-127.0.0.1}"
    port="${POLDEN_PORT:-8086}"
    name="${POLDEN_CONTAINER:-polden}"
    image="${POLDEN_IMAGE:-ghcr.io/mirivlad/polden:v0.12.0}"
    backup="$name-update-backup"

    if [[ ! "$port" =~ ^[0-9]{1,5}$ ]] || (( 10#$port < 1 || 10#$port > 65535 )); then
        echo "POLDEN_PORT должен быть от 1 до 65535." >&2
        return 1
    fi
    port=$((10#$port))
    command -v docker >/dev/null
    docker info >/dev/null
    if docker container inspect "$backup" >/dev/null 2>&1; then
        echo "Найден резервный контейнер $backup. Проверьте его перед повторным запуском." >&2
        return 1
    fi
    if docker container inspect "$name" >/dev/null 2>&1; then
        local compose_project project_data
        compose_project="$(docker container inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$name")"
        if [[ -n "$compose_project" && "$compose_project" != "<no value>" ]]; then
            echo "Контейнер $name управляется Compose/Portainer. Обновите его через соответствующий стек." >&2
            return 1
        fi
        project_data="$(docker container inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$name" | sed -n 's/^POLDEN_DATA_DIR=//p')"
        if [[ -n "$project_data" ]]; then
            echo "Контейнер $name хранит личные проекты. При обновлении передайте прежний том и настройки доступа." >&2
            return 1
        fi
    fi

    docker pull "$image"

    # Retain the old container until the new one answers its healthcheck.
    if docker container inspect "$name" >/dev/null 2>&1; then
        old_running="$(docker container inspect --format '{{.State.Running}}' "$name")"
        docker rename "$name" "$backup"
        if [[ "$old_running" == true ]] && ! docker stop "$backup" >/dev/null; then
            docker rename "$backup" "$name"
            return 1
        fi
    fi

    rollback() {
        docker rm -f "$name" >/dev/null 2>&1 || true
        if [[ -n "$old_running" ]]; then
            docker rename "$backup" "$name" || return 1
            if [[ "$old_running" == true ]]; then
                docker start "$name" >/dev/null || return 1
            fi
        fi
    }
    trap 'echo "Обновление прервано." >&2; rollback || echo "Не удалось автоматически восстановить контейнер." >&2; exit 130' INT TERM
    echo "Запуск контейнера..."
    if ! docker run -d --name "$name" --restart unless-stopped -p "$bind:$port:8080" "$image" >/dev/null; then
        echo "Не удалось запустить контейнер." >&2
        rollback || echo "Не удалось автоматически восстановить контейнер." >&2
        return 1
    fi
    for ((attempt=0; attempt<30; attempt++)); do
        if docker exec "$name" wget -q -O /dev/null http://127.0.0.1:8080/healthz; then
            break
        fi
        sleep 1
    done
    if (( attempt == 30 )); then
        echo "Новый контейнер не прошёл проверку запуска." >&2
        docker logs --tail 30 "$name" >&2 || true
        rollback || echo "Не удалось автоматически восстановить контейнер." >&2
        return 1
    fi
    trap - INT TERM
    if [[ -n "$old_running" ]]; then
        docker rm "$backup" >/dev/null
    fi

    printf '\nПолдень-САПР запущен.\n'
    printf 'На этом ПК: http://localhost:%s/\n' "$port"
    if [[ -n "${POLDEN_URL:-}" ]]; then
        printf 'Внешний адрес: %s\n' "$POLDEN_URL"
    fi
}
main "$@"
exit
