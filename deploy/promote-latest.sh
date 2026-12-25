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
stable_re='^v[0-9]+\.[0-9]+\.[0-9]+$'

printf '%s' "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin >/dev/null

fail() { echo "Ошибка продвижения latest: $*" >&2; exit 1; }
version_from_commit() {
    git tag --points-at "$1" --list 'v*' | grep -E "$stable_re" | sort -V | tail -n 1 || true
}
version_gte() {
    [[ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" == "$1" ]]
}

git fetch --force --tags origin
git fetch --force origin main:refs/remotes/origin/main
[[ "$GITHUB_REF_NAME" =~ $stable_re ]] || fail "событие не является стабильным тегом: $GITHUB_REF_NAME"
event_commit="$(git rev-parse "$GITHUB_REF_NAME^{commit}")"
[[ "$event_commit" == "$GITHUB_SHA" ]] || fail "GITHUB_SHA не совпадает с тегом $GITHUB_REF_NAME"
git merge-base --is-ancestor "$event_commit" origin/main || fail "тег $GITHUB_REF_NAME не входит в main"

current_git_version=""
if git rev-parse -q --verify 'refs/tags/latest^{commit}' >/dev/null; then
    latest_sha="$(git rev-parse 'refs/tags/latest^{commit}')"
    current_git_version="$(version_from_commit "$latest_sha")"
    [[ -n "$current_git_version" ]] || fail "Git latest указывает на коммит без стабильного тега: $latest_sha"
    echo "Git latest: $current_git_version ($latest_sha)"
else
    echo "Git latest: отсутствует"
fi

current_ghcr_version=""
current_ghcr_id=""
set +e
pull_image "$IMAGE:latest"
latest_pull_status=$?
set -e
if (( latest_pull_status == 0 )); then
    latest_revision="$(image_revision "$IMAGE:latest")"
    current_ghcr_id="$(image_id "$IMAGE:latest")"
    current_ghcr_version="$(version_from_commit "$latest_revision")"
    [[ -n "$current_ghcr_version" ]] || fail "GHCR latest указывает на ревизию без стабильного тега: $latest_revision"
    echo "GHCR latest: $current_ghcr_version ($latest_revision)"
elif (( latest_pull_status == 1 )); then
    echo "GHCR latest: отсутствует"
else
    fail "не удалось проверить GHCR latest (сеть или авторизация)"
fi

target_version=""
target_commit=""
target_image_id=""
mapfile -t candidates < <(git tag --list 'v*' | grep -E "$stable_re" | sort -Vr)
for tag in "${candidates[@]}"; do
    commit="$(git rev-parse "$tag^{commit}")"
    if ! git merge-base --is-ancestor "$commit" origin/main; then
        continue
    fi
    set +e
    pull_image "$IMAGE:$tag"
    status=$?
    set -e
    if (( status == 1 )); then
        echo "Образ $tag ещё не опубликован; проверяю предыдущий релиз."
        continue
    elif (( status == 2 )); then
        fail "ошибка сети или авторизации при проверке $IMAGE:$tag"
    fi
    revision="$(image_revision "$IMAGE:$tag")"
    [[ "$revision" == "$commit" ]] || fail "ревизия $IMAGE:$tag ($revision) не совпадает с тегом ($commit)"
    target_version="$tag"
    target_commit="$commit"
    target_image_id="$(image_id "$IMAGE:$tag")"
    break
done
[[ -n "$target_version" ]] || fail "не найден опубликованный проверенный стабильный релиз"
echo "Максимальный проверенный релиз: $target_version ($target_commit)"

for pointer in "$current_git_version" "$current_ghcr_version"; do
    if [[ -n "$pointer" ]] && ! version_gte "$target_version" "$pointer"; then
        fail "отказ откатить latest с $pointer на $target_version"
    fi
done

check_image_runtime "$IMAGE:$target_version" polden-latest-check

if [[ "$current_git_version" != "$target_version" ]]; then
    git -c user.name="github-actions[bot]" \
        -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
        tag -f -a latest -m "Latest stable Polden release: $target_version" "$target_commit"
    push_opts=()
    origin_url="$(git remote get-url origin)"
    case "$origin_url" in
        http://*|https://*)
            push_opts=(-c "http.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)")
            ;;
    esac
    git "${push_opts[@]}" push --force origin refs/tags/latest
    remote_sha="$(git ls-remote --tags origin 'refs/tags/latest^{}' | cut -f1)"
    [[ "$remote_sha" == "$target_commit" ]] || fail "Git refs/tags/latest не указывает на $target_version"
    current_git_version="$target_version"
else
    echo "Git refs/tags/latest уже указывает на $target_version"
fi

if [[ "$current_ghcr_version" != "$target_version" || "$current_ghcr_id" != "$target_image_id" ]]; then
    docker tag "$IMAGE:$target_version" "$IMAGE:latest"
    docker push "$IMAGE:latest"
    docker image rm "$IMAGE:latest" "$IMAGE:$target_version" >/dev/null 2>&1 || true
    docker pull "$IMAGE:latest"
    test "$(image_id "$IMAGE:latest")" = "$target_image_id"
    test "$(image_revision "$IMAGE:latest")" = "$target_commit"
    current_ghcr_version="$target_version"
    current_ghcr_id="$target_image_id"
else
    echo "GHCR latest уже указывает на $target_version"
fi

test "$(image_id "$IMAGE:latest")" = "$target_image_id"
test "$(image_revision "$IMAGE:latest")" = "$target_commit"
remote_sha="$(git ls-remote --tags origin 'refs/tags/latest^{}' | cut -f1)"
test "$remote_sha" = "$target_commit"
echo "Git refs/tags/latest и GHCR latest -> $target_version ($target_commit, $target_image_id)"
