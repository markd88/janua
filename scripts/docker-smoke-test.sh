#!/usr/bin/env bash
#
# Starts a Janua image with an empty data volume and checks that it serves requests.
# Usage: scripts/docker-smoke-test.sh <image>

set -euo pipefail

image="${1:?usage: docker-smoke-test.sh <image>}"
name="janua-smoke-$$"
timeout_seconds=30

cleanup() {
  local status=$?
  if (( status != 0 )); then
    echo "--- container logs ---" >&2
    docker logs "$name" >&2 || true
  fi
  # Cleanup must not replace the exit status of the test.
  docker rm --force "$name" >/dev/null 2>&1 || true
  docker volume rm "$name" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

fail() {
  echo "Smoke test failed: $1" >&2
  exit 1
}

docker volume create "$name" >/dev/null
docker run --detach --name "$name" --volume "$name:/app/data" --publish 127.0.0.1::3000 "$image" >/dev/null
address=$(docker port "$name" 3000/tcp)
base_url="http://$address"

deadline=$((SECONDS + timeout_seconds))
until [[ "$(curl --silent --fail --max-time 2 "$base_url/health" || true)" == '{"ok":true}' ]]; do
  [[ "$(docker inspect --format '{{.State.Running}}' "$name")" == "true" ]] || fail "the container exited"
  (( SECONDS < deadline )) || fail "/health did not answer within ${timeout_seconds}s"
  sleep 1
done
echo "OK /health"

for path in /admin /admin/admin.js /api/widget.js; do
  status=$(curl --silent --output /dev/null --max-time 10 --write-out '%{http_code}' "$base_url$path" || true)
  [[ "$status" == "200" ]] || fail "$path answered $status instead of 200"
  echo "OK $path"
done

# The stylesheet's name changes with its content, so take it from the page.
stylesheet=$(curl --silent --fail --max-time 10 "$base_url/admin" | grep -o '/admin/[^"]*\.css' | head -n 1 || true)
[[ -n "$stylesheet" ]] || fail "/admin references no stylesheet"
result=$(curl --silent --output /dev/null --max-time 10 --write-out '%{http_code} %{content_type}' "$base_url$stylesheet" || true)
[[ "$result" == "200 text/css"* ]] || fail "$stylesheet answered '$result' instead of 200 text/css"
echo "OK $stylesheet"
