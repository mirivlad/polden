#!/usr/bin/env bash
# Общие функции работы с образом и реестром для deploy/publish-release-image.sh
# и deploy/promote-latest.sh. Файл подключается через source.

pull_image() {
    local ref="$1" output status lower had_errexit=0
    case $- in *e*) had_errexit=1 ;; esac
    set +e
    output="$(docker pull "$ref" 2>&1)"
    status=$?
    (( had_errexit )) && set -e
    if (( status == 0 )); then
        return 0
    fi
    printf '%s\n' "$output" >&2
    lower="$(printf '%s' "$output" | tr '[:upper:]' '[:lower:]')"
    case "$lower" in
        *unauthorized*|*"authentication required"*|*denied*|*forbidden*|*"invalid username"*|*login*|*tls*|*"dial tcp"*|*"i/o timeout"*|*timeout*|*"no such host"*|*"connection refused"*|*proxyconnect*|*"bad gateway"*|*"service unavailable"*|*"internal server error"*)
            return 2
            ;;
        *"manifest unknown"*|*"not found"*|*404*)
            return 1
            ;;
        *)
            return 2
            ;;
    esac
}

image_revision() {
    docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$1"
}

image_id() {
    docker image inspect -f '{{.Id}}' "$1"
}

check_image_runtime() {
    local ref="$1" name="$2"
    docker rm -f "$name" >/dev/null 2>&1 || true
    docker run -d --name "$name" -p 127.0.0.1:8086:8080 "$ref" >/dev/null
    test "$(curl --retry 20 --retry-all-errors --retry-delay 1 -fsS http://127.0.0.1:8086/healthz)" = "ok"
    if [[ "${3:-}" == pcb- ]]; then
        curl -fsS http://127.0.0.1:8086/pcb.html | grep 'Полдень-ПП' >/dev/null
    elif [[ "${3:-}" == home- ]]; then
        curl -fsS http://127.0.0.1:8086/ | grep 'Инженерная мастерская' >/dev/null
    elif [[ "${3:-}" == sim- ]]; then
        curl -fsS http://127.0.0.1:8086/ | grep 'Полдень-СИМ' >/dev/null
    else
        curl -fsS http://127.0.0.1:8086/manifest.webmanifest | jq -e '.short_name == "Полдень-САПР"' >/dev/null
    fi
    docker rm -f "$name" >/dev/null
}
