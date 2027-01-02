#!/usr/bin/env bash
# Package the exact, already tested images and their respective source revisions.
set -euo pipefail
cd "$(dirname "$0")/.."
source deploy/lib-image.sh
bundle=${1:?platform tag}
out=$(realpath "${2:?new output directory}")
semver='v[0-9]+\.[0-9]+\.[0-9]+'
[[ $bundle =~ ^platform-($semver)-sim-($semver)-pcb-($semver)-home-($semver)$ ]]
cad=${BASH_REMATCH[1]}
sim=${BASH_REMATCH[2]}
pcb=${BASH_REMATCH[3]}
home=${BASH_REMATCH[4]}
mkdir "$out"
work=$(mktemp -d)
container=""
cleanup() {
    if [[ -n $container ]]; then docker rm "$container" >/dev/null; fi
    if [[ -f $work/src/.git ]]; then git worktree remove --force "$work/src"; fi
    rm -rf "$work"
}
trap cleanup EXIT
git archive "$bundle" compose.yaml INSTALL.md LICENSE | tar -xf - -C "$out"
repo=ghcr.io/mirivlad/polden
docker compose --env-file /dev/null -f "$out/compose.yaml" config --images | sort |
    diff - <(printf '%s\n' "$repo:$cad" "$repo-sim:$sim" "$repo-pcb:$pcb" "$repo-platform:$home" | sort)
git rev-parse "$bundle^{commit}" > "$out/REVISION"
save_image() {
    local name=$1 ref=$2 tag=$3
    test "$(image_revision "$ref")" = "$(git rev-parse "$tag^{commit}")"
    docker image inspect -f '{{.Id}} {{json .RepoDigests}}' "$ref" >> "$out/images.txt"
    docker save "$ref" | gzip -n > "$out/$name-linux-amd64.tar.gz"
}
save_image polden "$repo:$cad" "$cad"
save_image polden-sim "$repo-sim:$sim" "sim-$sim"
save_image polden-pcb "$repo-pcb:$pcb" "pcb-$pcb"
save_image polden-platform "$repo-platform:$home" "home-$home"
git archive --prefix=polden/ "pcb-$pcb" LICENSE pcb shared components sim/tests/pcb | gzip -n > "$out/polden-pcb-source.tar.gz"
git archive --prefix=polden/ "home-$home" LICENSE platform shared components pcb sim/src sim/tests/v1 cad/server cad/webcad/site/session.{html,css,js} | gzip -n > "$out/polden-platform-source.tar.gz"
git archive --prefix=polden/ "$cad" | gzip -n > "$out/polden-source.tar.gz"
git worktree add --quiet --detach "$work/src" "sim-$sim"
(cd "$work/src/sim" && bash scripts/source-kit.sh "$out/polden-sim-source.tar.gz")
cp "$work/src/sim/docs/"{BUILD,FORMAT,USAGE}.md "$out/"
container=$(docker create "$repo-sim:$sim")
docker cp "$container:/srv/sim" "$work/site"
(
    cd "$work/site"
    cp *.schema.json NOTICE.txt *LICENSE.txt "$out/"
    find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > "$out/CLIENT.sha256"
    tar -czf "$out/polden-sim-web.tar.gz" .
)
(
    cd "$out"
    sha256sum * > SHA256SUMS
    sha256sum -c SHA256SUMS
)
