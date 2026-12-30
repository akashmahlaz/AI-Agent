#!/bin/sh
# Starts an image, and goes back to the one before when it doesn't answer.
#   sh update.sh ghcr.io/owner/name:commit
set -eu
cd "$(dirname "$0")"
image="$1"
old="$(cat .image 2>/dev/null || true)"

start() { LOVECODE_IMAGE="$1" docker compose up -d --wait --wait-timeout 180 app; }

docker pull -q "$image"
if start "$image"; then
  echo "$image" > .image
  # Images of earlier versions, except the one to go back to.
  docker images --format '{{.Repository}}:{{.Tag}}' "${image%:*}" | grep -vxF -e "$image" -e "${old:-none}" | xargs -r docker rmi >/dev/null 2>&1 || true
  echo "Running $image"
  exit 0
fi
docker compose logs --tail 60 app || true
if [ -n "$old" ] && [ "$old" != "$image" ]; then
  echo "It didn't answer. Going back to $old"
  start "$old"
fi
exit 1
