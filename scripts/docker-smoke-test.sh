#!/usr/bin/env bash
#
# Starts a Janua image with an empty data volume and checks that it serves requests.
# Usage: scripts/docker-smoke-test.sh <image> [version]
# With a version, the image must have that one and say that it is a release.

set -euo pipefail

image="${1:?usage: docker-smoke-test.sh <image> [version]}"
version="${2:-}"
name="janua-smoke-$$"
marker="smoke-marker-$$"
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
docker run --detach --name "$name" --volume "$name:/app/data" --publish 127.0.0.1::3000 \
  --env JANUA_ADMIN_API_KEY=smoke-test-admin-key --env JANUA_CRAWL_ALLOW_PRIVATE_NETWORK=true \
  --env "JANUA_LEAD_WEBHOOK_URL=https://hooks.example/$marker" "$image" >/dev/null
address=$(docker port "$name" 3000/tcp)
base_url="http://$address"

deadline=$((SECONDS + timeout_seconds))
until [[ "$(curl --silent --fail --max-time 2 "$base_url/health" || true)" == '{"ok":true}' ]]; do
  [[ "$(docker inspect --format '{{.State.Running}}' "$name")" == "true" ]] || fail "the container exited"
  (( SECONDS < deadline )) || fail "/health did not answer within ${timeout_seconds}s"
  sleep 1
done
echo "OK /health"

if [[ -n "$version" ]]; then
  settings=$(curl --silent --fail --max-time 10 --header "X-API-Key: smoke-test-admin-key" "$base_url/api/admin/settings" || true)
  [[ "$settings" == *"\"version\":\"$version\""* ]] || fail "the image is not version $version"
  [[ "$settings" == *'"isRelease":true'* ]] || fail "the image does not say that it is a release"
  echo "OK version $version"
fi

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

# Websites are read in a worker thread, whose file only the compiled server looks for in dist.
sources="$base_url/api/admin/knowledge-sources"
curl --silent --fail --output /dev/null --max-time 10 --header "X-API-Key: smoke-test-admin-key" \
  --json '{"type":"website","url":"http://127.0.0.1:3000/demo"}' "$sources" || fail "the demo page was not accepted as a source"
deadline=$((SECONDS + timeout_seconds))
until list=$(curl --silent --max-time 10 --header "X-API-Key: smoke-test-admin-key" "$sources"); [[ "$list" == *'"status":"ready"'* ]]; do
  [[ "$list" != *'"status":"failed"'* ]] || fail "reading a website failed: $list"
  (( SECONDS < deadline )) || fail "a website was not read within ${timeout_seconds}s"
  sleep 1
done
echo "OK reading a website"

# An address from before the upgrade is copied into the database, and shown to nobody. No lead is submitted, so nothing
# is sent to it.
notifications=$(curl --silent --fail --max-time 10 --header "X-API-Key: smoke-test-admin-key" "$base_url/api/admin/lead-notifications" || true)
[[ "$notifications" == *'"kind":"webhook"'* ]] || fail "the old webhook address was not copied: $notifications"
[[ "$notifications" != *"$marker"* ]] || fail "the Admin API returned the webhook address"
logs=$(docker logs "$name" 2>&1)
[[ "$logs" == *'"event":"config.moved_to_admin"'* ]] || fail "the copy was not logged"
[[ "$logs" != *"$marker"* ]] || fail "the log contains the webhook address"
echo "OK copying the webhook address"
