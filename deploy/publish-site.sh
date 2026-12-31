#!/usr/bin/env bash
set -euo pipefail
source deploy/lib-image.sh
[[ "$GITHUB_REF_NAME" =~ ^(home|pcb)-(v[0-9]+\.[0-9]+\.[0-9]+)$ ]]
app=${BASH_REMATCH[1]}
version=${BASH_REMATCH[2]}
if [[ "$app" == home ]]; then app=platform; fi
git merge-base --is-ancestor "$GITHUB_SHA" origin/main
test "$(git rev-parse "$GITHUB_REF_NAME^{commit}")" = "$GITHUB_SHA"
image="ghcr.io/mirivlad/polden-$app"
ref="$image:$version"
docker load -i tested.tar.gz
id=$(image_id "polden-$app:test")
test "$(image_revision "polden-$app:test")" = "$GITHUB_SHA"
printf '%s' "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
if pull_image "$ref"; then
    test "$(image_revision "$ref")" = "$GITHUB_SHA"
    test "$(image_id "$ref")" = "$id"
else
    status=$?
    # A missing package may yield denied on the first GHCR read.
    if [[ $status != 1 ]]; then
        test "$(curl -sS -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $GH_TOKEN" \
            "$GITHUB_API_URL/users/mirivlad/packages/container/polden-$app")" = 404
    fi
    docker tag "$id" "$ref"
    docker push "$ref"
    docker pull "$ref"
    test "$(image_id "$ref")" = "$id"
fi
check_image_runtime "$ref" polden-site-test "${GITHUB_REF_NAME%%-*}-"
