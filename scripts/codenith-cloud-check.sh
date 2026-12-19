#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License. See License.txt in the project root for license information.

# Run only committed files in a disposable, network-isolated Linux workspace.
set -euo pipefail
if (( $# != 1 )); then
  echo "Usage: bash scripts/codenith-cloud-check.sh syntax|test" >&2
  exit 2
fi
case "$1" in
  syntax) command=(node --check codenith-cloud/worker/index.js) ;;
  test) command=(node --test codenith-cloud/scripts/tests.mjs) ;;
  *) echo "Unsupported check" >&2; exit 2 ;;
esac
image=node:24-bookworm-slim
commit=$(git rev-parse --verify 'HEAD^{commit}')
name="codenith-$(cat /proc/sys/kernel/random/uuid)"
cleanup() {
  timeout 10s docker rm -f "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
echo "Checking $commit with $image"
# Never mount the host worktree, Docker socket, HOME or runner credentials.
git archive --format=tar "$commit" |
  timeout --kill-after=8s 180s docker run --rm -i --pull=never --name "$name" \
    --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges \
    --user=1000:1000 --cpus=1 --memory=1g --memory-swap=1g --pids-limit=128 \
    --tmpfs /workspace:rw,nosuid,nodev,noexec,size=512m,mode=1777 \
    --tmpfs /tmp:rw,nosuid,nodev,noexec,size=64m,mode=1777 \
    --env HOME=/tmp --workdir /workspace "$image" sh -ec '
      tar -xf - --no-same-owner --no-same-permissions
      test "$(id -u)" = 1000
      test ! -e /var/run/docker.sock
      test ! -e .git
      test -z "${GITHUB_TOKEN:-}"
      test ! -e /sys/class/net/eth0
      test -s product.json
      exec "$@"
    ' workspace "${command[@]}"
