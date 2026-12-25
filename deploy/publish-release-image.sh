#!/usr/bin/env bash
set -Eeuo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
# shellcheck source=deploy/lib-image.sh
source "$root/deploy/lib-image.sh"

: "${IMAGE:?}"
: "${GITHUB_REF_NAME:?}"
: "${GITHUB_SHA:?}"
: "${GH_TOKEN:?}"
: "${GITHUB_ACTOR:?}"

ref="$IMAGE:$GITHUB_REF_NAME"
docker load < polden-test-linux-amd64.tar.gz
tested_id="$(image_id polden:test)"
printf '%s' "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin

set +e
pull_image "$ref"
pull_status=$?
set -e
if (( pull_status == 0 )); then
    echo "Versioned image $ref already exists and is kept unchanged."
elif (( pull_status == 1 )); then
    docker tag polden:test "$ref"
    docker push "$ref"
    docker image rm "$ref" >/dev/null
    docker pull "$ref"
    test "$(image_id "$ref")" = "$tested_id"
else
    echo "Cannot check existing versioned image $ref; refusing to overwrite it." >&2
    exit 1
fi

docker image rm polden:test >/dev/null
test "$(image_revision "$ref")" = "$GITHUB_SHA"
docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "$ref" | tee image-digest.txt
check_image_runtime "$ref" polden-published
docker save "$ref" | gzip -1 > polden-linux-amd64.tar.gz
sha256sum polden-linux-amd64.tar.gz > SHA256SUMS
