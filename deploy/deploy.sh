#!/usr/bin/env bash
# Puts one commit of main live, and goes back to the one before if that does not work out.
#
#   sudo inp-lab-deploy <full commit id>
#
# deploy/setup-server.sh installs this as /usr/local/sbin/inp-lab-deploy. The SSH key GitHub holds
# can run this and nothing else, so the commit id is the only thing it gets to choose.
set -euo pipefail

root=${INP_LAB_ROOT:-/opt/inp-lab}
app=$root/app
live=$root/live

commit=${1:-}
[[ $commit =~ ^[0-9a-f]{40}$ ]] || { echo 'usage: inp-lab-deploy <full commit id>' >&2; exit 2; }

exec 9>"$root/lock"
flock --nonblock 9 || { echo 'another deploy is under way' >&2; exit 1; }

cd "$app"
set -a
# shellcheck source=/dev/null
. "$root/.env"
set +a
: "${DOMAIN:?missing from $root/.env}"

compose() {
  docker compose --env-file "$root/.env" -f "$app/compose.yaml" -f "$app/compose.prod.yaml" "$@"
}

# Checks out a commit, so that its Compose files and security profile match its images.
start() {
  export IMAGE_TAG=$1
  git checkout --quiet --force --detach "$1" && compose pull --quiet && compose up --detach --wait --wait-timeout 240 --remove-orphans
}

check() {
  # Through nginx and its certificate, without depending on how the network treats a server that
  # calls its own public address.
  CURL_OPTIONS=${CHECK_CURL_OPTIONS:---resolve $DOMAIN:443:127.0.0.1} "$app/deploy/check-live.sh" "https://$DOMAIN"
}

git fetch --quiet origin main
git merge-base --is-ancestor "$commit" origin/main || { echo "$commit is not on main" >&2; exit 1; }

previous=$(cat "$live" 2>/dev/null || true)
echo "deploying $commit, now live: ${previous:-nothing}"

if start "$commit" && check; then
  echo "$commit" >"$live"
  # Keeps a week of images, so that going back does not have to download anything.
  docker image prune --all --force --filter until=168h >/dev/null
  echo "live: $commit"
  exit 0
fi

echo 'the new version does not work' >&2
compose ps >&2 || true
compose logs --no-log-prefix --tail 40 api worker web >&2 || true
if [[ -n $previous && $previous != "$commit" ]]; then
  # The database keeps any change the new version made to it, so migrations may only add things.
  if start "$previous"; then echo "went back to $previous" >&2; else echo "going back to $previous FAILED" >&2; fi
fi
exit 1
