#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

export no_proxy=127.0.0.1,localhost
project="polden-deploy-test-$$-$RANDOM"
compose=(docker compose --env-file /dev/null -p "$project" -f compose.yaml)
legacy=(docker compose --env-file /dev/null -p "$project" -f webcad/compose.yaml)
unset POLDEN_DEVICE_ORIGINS POLDEN_WORKSPACE_ORIGINS POLDEN_IMAGE SIM_IMAGE POLDEN_PUBLIC_URL POLDEN_OWNER_ORIGIN PLATFORM_URL SIM_PUBLIC_URL CAD_PUBLIC_URL PCB_PUBLIC_URL
"${compose[@]}" config --images | sort | grep -cEx 'ghcr\.io/mirivlad/polden(-sim)?:v[0-9]+\.[0-9]+\.[0-9]+' | grep -qx 2
POLDEN_IMAGE=registry.example/cad:pin SIM_IMAGE=registry.example/sim:pin \
    "${compose[@]}" config --images | sort | diff - <(printf 'registry.example/cad:pin\nregistry.example/sim:pin\n')
"${legacy[@]}" config --quiet
docker compose -f sim/compose.yaml config --quiet
test "$(readlink webcad/Dockerfile)" = "../deploy/Dockerfile"
bash -n update-web.sh
if [[ -z "${POLDEN_TEST_IMAGE:-}" ]]; then
    echo "Проверка конфигурации пройдена."
    exit 0
fi

if [[ "${PLATFORM_BROWSER:-}" == 1 ]]; then
    "${compose[@]}" config --images | sort | diff - <(printf '%s\n' "$POLDEN_TEST_IMAGE" "$SIM_TEST_IMAGE" | sort)
fi
export POLDEN_IMAGE="$POLDEN_TEST_IMAGE" SIM_IMAGE="${SIM_TEST_IMAGE:-}"
export POLDEN_BIND=127.0.0.1 SIM_BIND=127.0.0.1
read -r POLDEN_PORT SIM_PORT < <(python3 - <<'PY'
import socket
with socket.socket() as a, socket.socket() as b:
    for s in (a, b):
        s.bind(("127.0.0.1", 0))
    print(a.getsockname()[1], b.getsockname()[1])
PY
)
export POLDEN_PORT SIM_PORT
export CAD_URL="http://127.0.0.1:$POLDEN_PORT" SIM_URL="http://localhost:$SIM_PORT"
cleanup() {
    "${compose[@]}" down -v --remove-orphans
}
backup=$(mktemp)
trap 'rm -f "$backup"; cleanup' EXIT
up=(up -d --wait --wait-timeout 90 --pull missing)
old_cad() {
    POLDEN_IMAGE=ghcr.io/mirivlad/polden:v0.8.2 "${legacy[@]}" up -d --pull missing
    curl -fsS --retry 20 --retry-all-errors --retry-delay 1 "$CAD_URL/healthz" | grep -qx ok
}
export POLDEN_DATA_DIR="" REGISTRATION_MODE=""
"${compose[@]}" "${up[@]}"
curl -fsS "$CAD_URL/healthz" | grep -qx ok
curl -fsS "$SIM_URL/healthz" | grep -qx ok
curl -fsS "$CAD_URL/tools.json?launcher" | jq -e --arg url "$SIM_URL" '.sim == $url'
curl -fsS "$CAD_URL/" | grep 'id="launch-sim"' >/dev/null
curl -fsS "$SIM_URL/" | grep "$CAD_URL" >/dev/null
if [[ "${PLATFORM_BROWSER:-}" == 1 ]]; then
    node sim/tests/platform.mjs
    (
        export CAD_PUBLIC_URL="$CAD_URL" SIM_PUBLIC_URL="$SIM_URL"
        export PLATFORM_URL="http://desk.localhost:$SIM_PORT" PCB_PUBLIC_URL="http://board.localhost:$SIM_PORT"
        "${compose[@]}" "${up[@]}"
        node sim/tests/addresses.mjs
        # A second deployment uses different names with the same exact images.
        export PLATFORM_URL=https://work.example.test SIM_PUBLIC_URL=https://lab.example.test
        export CAD_PUBLIC_URL=https://model.example.test PCB_PUBLIC_URL=https://layout.example.test
        "${compose[@]}" "${up[@]}"
        site=$(curl -fsS -H 'Host: work.example.test' "$SIM_URL/")
        for address in "$CAD_PUBLIC_URL" "$SIM_PUBLIC_URL" "$PCB_PUBLIC_URL"; do
            grep -Fq "href=\"$address\"" <<< "$site"
        done
        curl -fsS -H 'Host: layout.example.test' "$SIM_URL/" | grep 'id="board"' >/dev/null
        curl -fsS -H 'Host: model.example.test' "$CAD_URL/" | grep -F "$PLATFORM_URL" >/dev/null
        # Older file-only deployments used PLATFORM_URL for the CAD site.
        unset CAD_PUBLIC_URL PCB_PUBLIC_URL
        export PLATFORM_URL=https://model.example.test
        "${compose[@]}" "${up[@]}"
        curl -fsS "$SIM_URL/platform/" | grep -F "href=\"$PLATFORM_URL\"" >/dev/null
    )
fi
cleanup

# Start with a real, pre-platform CAD volume. Check exact project bytes after upgrade and recreation.
export POLDEN_DATA_DIR=/data REGISTRATION_MODE=disabled POLDEN_OWNER_ORIGIN="$CAD_URL"
old_cad
api="$CAD_URL/api/v1"
post=(curl -fsS -H "Origin: $CAD_URL" -H 'Content-Type: application/json')
folder="$("${post[@]}" --data '{"name":"Persistent"}' "$api/folders" | jq -er .id)"
model='{"format":"freeshape","features":[],"name":"Original"}'
id="$("${post[@]}" --data "$model" "$api/folders/$folder/projects?name=Sample" | jq -er .id)"
for image in "$SIM_IMAGE" ghcr.io/mirivlad/polden-sim:v1.2.0 "$SIM_IMAGE"; do
    SIM_IMAGE="$image" "${compose[@]}" "${up[@]}"
    docker volume inspect "${project}_polden-projects" >/dev/null
    curl -fsS "$SIM_URL/healthz" | grep -qx ok
    test "$(curl -fsS "$api/projects/$id/versions/1")" = "$model"
done
"${compose[@]}" exec -T polden polden backup /tmp/copy.sqlite
"${compose[@]}" exec -T polden cat /tmp/copy.sqlite > "$backup"
cleanup
"${compose[@]}" run --rm -T polden restore - < "$backup"
"${compose[@]}" "${up[@]}"
test "$(curl -fsS "$api/projects/$id/versions/1")" = "$model"
cleanup

# An existing administrator must still be able to sign in on the same HTTPS origin.
unset POLDEN_OWNER_ORIGIN
export REGISTRATION_MODE=closed POLDEN_PUBLIC_URL=https://cad.example.test SIM_PUBLIC_URL=https://sim.example.test
old_cad
printf '%s\n' 'administrator test password' |
    "${legacy[@]}" exec -T polden polden bootstrap-admin admin@example.test
"${compose[@]}" "${up[@]}"
curl -fsS -H 'Host: cad.example.test' "$api/status" | jq -e '.accounts and .projects'
curl -fsS "$CAD_URL/tools.json?launcher" | jq -e --arg url "$SIM_PUBLIC_URL" '.sim == $url'
curl -fsS "$SIM_URL/" | grep "$POLDEN_PUBLIC_URL" >/dev/null
curl -fsS -o /dev/null "$api/account/login" \
    -H 'Host: cad.example.test' -H "Origin: $POLDEN_PUBLIC_URL" -H 'Content-Type: application/json' \
    --data '{"Email":"admin@example.test","Password":"administrator test password"}'
if [[ "${PLATFORM_BROWSER:-}" == 1 ]]; then
    node sim/tests/workspace.mjs "$project"
fi
echo "Проверены чистая установка, переход с САПР, проект, откат СИМ, восстановление и вход администратора."
