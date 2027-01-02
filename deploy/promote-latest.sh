#!/usr/bin/env bash
set -Eeuo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
source deploy/lib-image.sh

: "${IMAGE:?}" "${GITHUB_REF_NAME:?}" "${GITHUB_SHA:?}" "${GH_TOKEN:?}" "${GITHUB_ACTOR:?}"
fail() { echo "Ошибка продвижения latest: $*" >&2; exit 1; }
semver='v[0-9]+\.[0-9]+\.[0-9]+'
git fetch --force --tags origin
git fetch --force origin main:refs/remotes/origin/main
if [[ "$GITHUB_REF_NAME" != main ]]; then
    [[ "$GITHUB_REF_NAME" =~ ^(sim-|pcb-|home-)?${semver}$ ]] || fail "нестабильный тег"
    [[ "$(git rev-parse "refs/tags/$GITHUB_REF_NAME^{commit}")" == "$GITHUB_SHA" ]] || fail "тег изменён"
fi
git merge-base --is-ancestor "$GITHUB_SHA" origin/main
printf '%s' "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin >/dev/null

# Reconcile all four packages even when an older event replaces a pending workflow.
select_version() {
    local image=$1 prefix=$2 previous=$3 ref tag commit revision current="" version=""
    local pattern="^${prefix}${semver}$"
    if pull_image "$image:latest"; then
        revision=$(image_revision "$image:latest")
        current=$(git tag --points-at "$revision" | grep -E "$pattern" | sort -V | tail -1) ||
            fail "нет тега для $image:latest ($revision)"
    elif [[ $? != 1 ]]; then
        fail "не удалось проверить $image:latest"
    fi
    while read -r tag; do
        commit=$(git rev-parse "refs/tags/$tag^{commit}")
        git merge-base --is-ancestor "$commit" origin/main || continue
        ref="$image:${tag#"$prefix"}"
        if pull_image "$ref"; then
            [[ "$(image_revision "$ref")" == "$commit" ]] || fail "неверная ревизия $ref"
            version=${tag#"$prefix"}
            break
        elif [[ $? != 1 ]]; then
            fail "ошибка доступа к $ref"
        fi
    done < <(git tag --list "${prefix}v*" | grep -E "$pattern" | sort -Vr)
    [[ -n "$version" ]] || fail "нет опубликованной версии $image"
    for floor in "${current#"$prefix"}" "$previous"; do
        [[ "$(printf '%s\n' "$floor" "$version" | sort -V | tail -1)" == "$version" ]] ||
            fail "отказ откатить $image с $floor на $version"
    done
    check_image_runtime "$ref" polden-latest-check "$prefix"
    promoted=$version
}

publish_alias() {
    local image=$1 version=$2 ref="$1:$2" id
    id=$(image_id "$ref")
    if [[ "$(image_id "$image:latest" 2>/dev/null || true)" != "$id" ]]; then
        docker tag "$ref" "$image:latest"
        docker push "$image:latest"
        docker pull "$image:latest"
        test "$(image_id "$image:latest")" = "$id"
    fi
    echo "$image:latest -> $version ($id)"
}

latest=refs/tags/latest
before=$(git rev-parse -q --verify "$latest" || true)
cad_floor="" sim_floor="" pcb_floor="" home_floor=""
if [[ -n "$before" ]]; then
    old=$(git tag --points-at "$latest^{commit}" --list 'platform-*' | head -1)
    if [[ "$old" =~ ^platform-(${semver})-sim-(${semver})(-pcb-(${semver})-home-(${semver}))?$ ]]; then
        cad_floor=${BASH_REMATCH[1]}
        sim_floor=${BASH_REMATCH[2]}
        pcb_floor=${BASH_REMATCH[4]:-}
        home_floor=${BASH_REMATCH[5]:-}
    else
        # First transition from a CAD-only tag.
        cad_floor=$(git tag --points-at "$latest^{commit}" | grep -E "^${semver}$" | sort -V | tail -1) ||
            fail "неизвестный Git latest"
    fi
fi
select_version "$IMAGE" "" "$cad_floor"
cad=$promoted
select_version "$IMAGE-sim" sim- "$sim_floor"
sim=$promoted
select_version "$IMAGE-pcb" pcb- "$pcb_floor"
pcb=$promoted
select_version "$IMAGE-platform" home- "$home_floor"
home=$promoted
# A coordinated release has four version tags on the same main commit.
# Each publisher triggers reconciliation. Keep stable intact until all four
# images are available, even if a previous version could fill a missing slot.
tags=$(git tag --points-at HEAD)
if grep -Eq "^$semver$" <<< "$tags" && grep -Eq "^sim-$semver$" <<< "$tags" &&
   grep -Eq "^pcb-$semver$" <<< "$tags" && grep -Eq "^home-$semver$" <<< "$tags"; then
    for tag in "$cad" "sim-$sim" "pcb-$pcb" "home-$home"; do
        if ! grep -Fxq "$tag" <<< "$tags"; then
            echo "Waiting for all four images from HEAD. Stable references unchanged."
            exit 0
        fi
    done
fi
bundle="platform-$cad-sim-$sim-pcb-$pcb-home-$home"
git diff --quiet HEAD -- compose.yaml
trap 'git restore --source=HEAD --staged --worktree -- compose.yaml' EXIT
for spec in "polden:$cad" "polden-sim:$sim" "polden-pcb:$pcb" "polden-platform:$home"; do
    sed -Ei "s|(ghcr.io/mirivlad/${spec%:*}:)$semver|\\1${spec#*:}|" compose.yaml
done
# A failed asset upload can leave an immutable distribution tag. Re-test its pinned file.
commit=$(git rev-parse -q --verify "refs/tags/$bundle^{commit}" || true)
if [[ -n "$commit" ]]; then
    git show "$commit:compose.yaml" | cmp - compose.yaml || fail "комплект уже существует с другим Compose"
fi
POLDEN_TEST_IMAGE="$IMAGE:$cad" SIM_TEST_IMAGE="$IMAGE-sim:$sim" PCB_TEST_IMAGE="$IMAGE-pcb:$pcb" \
    PLATFORM_TEST_IMAGE="$IMAGE-platform:$home" VERIFY_PINS=1 PLATFORM_BROWSER=1 PREVIOUS_STACK=1 bash deploy/test-compose.sh

push_opts=()
if [[ "$(git remote get-url origin)" == https://* ]]; then
    push_opts=(-c "http.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)")
fi
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
if [[ -z "$commit" ]]; then
    parents=(-p HEAD)
    if [[ -n "$sim_floor" ]]; then parents+=(-p "$latest^{commit}"); fi
    git add compose.yaml
    commit=$(git commit-tree "$(git write-tree)" "${parents[@]}" -m "$bundle")
    git tag -a "$bundle" -m "$bundle" "$commit"
fi
git "${push_opts[@]}" push origin "refs/tags/$bundle"
bash deploy/publish-bundle.sh "$bundle" "$commit"

publish_alias "$IMAGE" "$cad"
publish_alias "$IMAGE-sim" "$sim"
publish_alias "$IMAGE-pcb" "$pcb"
publish_alias "$IMAGE-platform" "$home"
if [[ "$(git rev-parse -q --verify "$latest^{commit}" || true)" != "$commit" ]]; then
    git tag -f -a latest -m "$bundle" "$commit"
fi
git "${push_opts[@]}" push --atomic "--force-with-lease=$latest:$before" origin \
    "$latest" "$commit:refs/heads/platform-stable"
for ref in "$latest^{}" "refs/tags/$bundle^{}" refs/heads/platform-stable; do
    test "$(git ls-remote origin "$ref" | cut -f1)" = "$commit"
done
echo "$bundle -> $commit"
