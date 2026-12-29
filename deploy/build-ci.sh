#!/usr/bin/env bash
# Keep the release Dockerfiles and all tags/digests intact when a runner
# exhausts the public ECR quota. Never retry a failed build step as a pull.
set -euo pipefail
file=$1
shift
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if docker build -f "$file" "$@" . 2>&1 | tee "$tmp/log"; then
  exit 0
fi
grep -Ei 'public\.ecr\.aws/.*(429|toomanyrequests)' "$tmp/log" >/dev/null || exit 1
echo 'Public ECR rate limit. Retrying the same official image references on Docker Hub.'
sed 's|^FROM public.ecr.aws/docker/library/|FROM docker.io/library/|' "$file" > "$tmp/Dockerfile"
docker build -f "$tmp/Dockerfile" "$@" .
