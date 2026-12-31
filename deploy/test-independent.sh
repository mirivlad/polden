#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for app in cad sim pcb platform; do
    case "$app" in
      cad) image=${POLDEN_TEST_IMAGE:?};;
      sim) image=${SIM_TEST_IMAGE:?};;
      pcb) image=${PCB_TEST_IMAGE:?};;
      platform) image=${PLATFORM_TEST_IMAGE:?};;
    esac
    (
        id=$(docker run --rm -d -p 127.0.0.1::8080 "$image")
        trap 'docker stop "$id" >/dev/null' EXIT
        APP_URL="http://$(docker port "$id" 8080/tcp)"
        export APP_URL APP="$app"
        curl -fsS --retry 10 --retry-all-errors --retry-delay 1 "$APP_URL/healthz" | grep -qx ok
        node sim/tests/independent.mjs
    )
done
