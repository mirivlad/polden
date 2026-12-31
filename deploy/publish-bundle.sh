#!/usr/bin/env bash
# Called only by the publishing workflow after the immutable tag has been verified.
set -euo pipefail
bundle=${1:?platform tag}
commit=${2:?verified commit}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if ! gh release view "$bundle" >/dev/null 2>&1; then
    bash deploy/package-platform.sh "$bundle" "$work/kit"
    gh release create "$bundle" "$work/kit/"* --verify-tag --latest=false \
        --title "Полдень · ${bundle#platform-}" \
        --notes "Установка и обновление — https://github.com/$GITHUB_REPOSITORY/blob/$bundle/INSTALL.md"
fi
gh release view "$bundle" --json isDraft,isPrerelease --jq '.isDraft or .isPrerelease' | grep -qx false
gh release download "$bundle" -D "$work/download"
cd "$work/download"
test "$(cat REVISION)" = "$commit"
for name in polden polden-sim polden-pcb polden-platform; do
    for kind in linux-amd64 source; do
        grep -Fq "  $name-$kind.tar.gz" SHA256SUMS
    done
done
sha256sum -c SHA256SUMS
