#!/usr/bin/env bash
set -Eeuo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

compose=("docker" "compose" "-f" "$root/compose.yaml")

test "$(docker compose -f "$root/compose.yaml" config --images)" = "ghcr.io/mirivlad/polden:latest"
test "$(POLDEN_IMAGE=registry.example/polden:pin docker compose -f "$root/compose.yaml" config --images)" = "registry.example/polden:pin"
docker compose -f "$root/webcad/compose.yaml" config --quiet
test -L "$root/webcad/Dockerfile"
test "$(readlink "$root/webcad/Dockerfile")" = "../deploy/Dockerfile"
bash -n "$root/update-web.sh"

if [[ -z "${POLDEN_TEST_IMAGE:-}" ]]; then
    echo "Статическая проверка compose и совместимого пути пройдена."
    exit 0
fi

command -v curl >/dev/null
port="$(python3 - <<'PY'
import socket
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    print(s.getsockname()[1])
PY
)"
project="polden-deploy-test-$$-$RANDOM"
cleanup() {
    docker compose -p "$project" -f "$root/compose.yaml" down -v --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

export POLDEN_IMAGE="$POLDEN_TEST_IMAGE"
export POLDEN_PORT="$port"
export POLDEN_BIND=127.0.0.1
export POLDEN_DATA_DIR=/data
export REGISTRATION_MODE=disabled
export POLDEN_OWNER_ORIGIN="http://127.0.0.1:$port"

"${compose[@]}" -p "$project" up -d --wait --pull never
test "$(curl -fsS "http://127.0.0.1:$port/healthz")" = "ok"
curl -fsS -X POST "http://127.0.0.1:$port/api/v1/folders" \
    -H "Origin: http://127.0.0.1:$port" -H 'Content-Type: application/json' \
    --data '{"name":"Persistent"}' >/dev/null
folders="$(curl -fsS "http://127.0.0.1:$port/api/v1/folders")"
grep -q '"name":"Persistent"' <<<"$folders"
docker volume inspect "${project}_polden-projects" >/dev/null

# Recreate the container with the same volume and make sure projects survive.
"${compose[@]}" -p "$project" down
"${compose[@]}" -p "$project" up -d --wait --pull never
folders="$(curl -fsS "http://127.0.0.1:$port/api/v1/folders")"
grep -q '"name":"Persistent"' <<<"$folders"

# Switch the same stack to account mode with an HTTPS public origin.
"${compose[@]}" -p "$project" down -v
unset POLDEN_OWNER_ORIGIN
export REGISTRATION_MODE=closed
export POLDEN_PUBLIC_URL="https://cad.example.test"
"${compose[@]}" -p "$project" up -d --wait --pull never
status="$(curl -fsS -H 'Host: cad.example.test' "http://127.0.0.1:$port/api/v1/status")"
python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert d["accounts"] is True and d["projects"] is True' "$status"
printf '%s\n' 'administrator test password' |
    "${compose[@]}" -p "$project" exec -T polden polden bootstrap-admin admin@example.test
code="$(curl -sS -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$port/api/v1/account/login" \
    -H 'Host: cad.example.test' -H 'Origin: https://cad.example.test' -H 'Content-Type: application/json' \
    --data '{"Email":"admin@example.test","Password":"administrator test password"}')"
test "$code" = 200

echo "Проверка compose, сохранения тома и режима аккаунтов пройдена."
