#!/usr/bin/env bash
# Test the public names with local images, disposable storage and a one-day certificate.
set -euo pipefail
cd "$(dirname "$0")/.."
export POLDEN_IMAGE="${POLDEN_TEST_IMAGE:?}" SIM_IMAGE="${SIM_TEST_IMAGE:?}"
export PCB_IMAGE="${PCB_TEST_IMAGE:?}" PLATFORM_IMAGE="${PLATFORM_TEST_IMAGE:?}"
export POLDEN_BIND=127.0.0.1 SIM_BIND=127.0.0.1 PCB_BIND=127.0.0.1 PLATFORM_BIND=127.0.0.1
export POLDEN_PORT=0 SIM_PORT=0 PCB_PORT=0 PLATFORM_PORT=0
unset POLDEN_DATA_DIR POLDEN_OWNER_ORIGIN POLDEN_PUBLIC_URL POLDEN_WORKSPACE_ORIGINS POLDEN_DEVICE_ORIGINS REGISTRATION_MODE
export CAD_PUBLIC_URL=https://cad.polden.mirv.top SIM_PUBLIC_URL=https://sim.polden.mirv.top PLATFORM_URL=https://polden.mirv.top PCB_PUBLIC_URL=https://pcb.polden.mirv.top
p=pcb-nginx-test-$$-$RANDOM
compose=(docker compose --env-file /dev/null -p "$p" -f compose.yaml)
tmp=$(mktemp -d)
image=$(awk '/^FROM / {print $2; exit}' pcb/Dockerfile)
container=
cleanup() {
    if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null; fi
    "${compose[@]}" down -v
    rm -rf "$tmp"
}
trap cleanup EXIT
openssl req -new -x509 -nodes -days 1 -newkey rsa:2048 -subj '/CN=polden.mirv.top' -addext "subjectAltName=DNS:polden.mirv.top,DNS:*.polden.mirv.top" -keyout "$tmp/privkey.pem" -out "$tmp/fullchain.pem" 2>/dev/null
docker run --rm --network none -v "$tmp:/etc/nginx/polden:ro" -v "$PWD/deploy/nginx.conf:/etc/nginx/conf.d/default.conf:ro" "$image" nginx -t
"${compose[@]}" up -d --wait --pull never
sed -e 's/127.0.0.1:18743/polden-platform:8080/g' -e 's/127.0.0.1:8086/polden:8080/g' -e 's/127.0.0.1:18744/polden-sim:8080/g' -e 's/127.0.0.1:18745/polden-pcb:8080/g' deploy/nginx.conf > "$tmp/site.conf"
container=$(docker run -d --network "${p}_default" -p 127.0.0.1::443 -v "$tmp:/etc/nginx/polden:ro" -v "$tmp/site.conf:/etc/nginx/conf.d/default.conf:ro" "$image")
proxy=$(docker port "$container" 443/tcp)
for site in "$PLATFORM_URL" "$CAD_PUBLIC_URL" "$SIM_PUBLIC_URL" "$PCB_PUBLIC_URL"; do
  curl --noproxy '*' --retry 5 --retry-all-errors --cacert "$tmp/fullchain.pem" --connect-to "::${proxy}" -fsS "$site/" > "$tmp/${site#https://}"
  echo "$site $(grep -oE '<title>[^<]*' "$tmp/${site#https://}" | head -1)"
done
TLS_PORT=${proxy##*:} node sim/tests/nginx.mjs
