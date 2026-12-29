#!/usr/bin/env bash
# Tests what can be tested of a deployment without a server: that a bad release is taken back,
# that nginx does what its configuration says, and that production publishes nothing but the UI.
# Needs docker, node, git, curl, jq and openssl, and ports 80, 443 and 4200 free.
set -euo pipefail

deploy=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
nginx=inp-lab-nginx-test
fake_web=

cleanup() {
  docker rm --force "$nginx" >/dev/null 2>&1 || true
  [[ -z $fake_web ]] || kill "$fake_web" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

failures=0
expect() {
  if [[ $2 == "$3" ]]; then echo "  ok    $1"; else echo "  FAIL  $1: expected '$3', got '$2'"; failures=$((failures + 1)); fi
}

echo 'Deploying:'
server=$work/server
origin=$work/origin
mkdir -p "$server" "$work/bin"
cat >"$work/bin/docker" <<'STUB'
#!/usr/bin/env bash
[[ " $* " != *' up '* ]] || echo "$IMAGE_TAG" >>"$STARTED"
STUB
chmod +x "$work/bin/docker"
in_origin() { git -C "$origin" -c user.name=test -c user.email=test@example.invalid "$@"; }
release() { # A commit whose live check ends the way it is told to.
  mkdir -p "$origin/deploy"
  printf '#!/bin/sh\n# %s\nexit %s\n' "$1" "$2" >"$origin/deploy/check-live.sh"
  chmod +x "$origin/deploy/check-live.sh"
  in_origin add . && in_origin commit --quiet -m "$1" && in_origin rev-parse HEAD
}
git init --quiet --initial-branch main "$origin"
first=$(release first 0)
git clone --quiet "$origin" "$server/app"
second=$(release second 0)
broken=$(release broken 1)
in_origin checkout --quiet -b elsewhere
stray=$(release stray 0)
in_origin checkout --quiet main
echo 'DOMAIN=inplab.example' >"$server/.env"

run_deploy() {
  local code=0
  INP_LAB_ROOT=$server STARTED=$work/started PATH=$work/bin:$PATH "$deploy/deploy.sh" "$@" >"$work/log" 2>&1 || code=$?
  echo "$code"
}
expect 'the first release goes live' "$(run_deploy "$first") $(cat "$server/live")" "0 $first"
expect 'so does the next' "$(run_deploy "$second") $(cat "$server/live")" "0 $second"
expect 'a broken one is reported' "$(run_deploy "$broken")" 1
expect '... and the one before is started again' "$(tail -n 2 "$work/started" | paste -sd' ')" "$broken $second"
expect '... and stays the live one' "$(cat "$server/live") $(git -C "$server/app" rev-parse HEAD)" "$second $second"
expect 'a commit that is not on main is refused' "$(run_deploy "$stray")" 1
expect 'anything but a commit id is refused' "$(run_deploy "main; id")" 2
expect 'and so is nothing at all' "$(run_deploy)" 2
expect 'refusals start nothing' "$(wc -l <"$work/started" | tr -d ' ')" 4

echo 'The production Compose file:'
production() { docker compose -f "$deploy/../compose.yaml" -f "$deploy/../compose.prod.yaml" config "$@"; }
expect 'refuses to work without settings' "$(production --quiet >/dev/null 2>&1 && echo works || echo refuses)" refuses
export DOMAIN=inplab.example ALLOWED_HOSTS=inplab.example OWN_ADDRESSES=93.184.216.34
expect 'publishes the UI on loopback and nothing else' \
  "$(production --format json | jq -r '[.services[].ports // [] | .[] | "\(.host_ip):\(.published)"] | join(" ")')" 127.0.0.1:4200
expect 'builds nothing' "$(production --format json | jq '[.services[] | select(.build)] | length')" 0
expect 'limits the memory of every service' "$(production --format json | jq '[.services[] | select(.mem_limit == null)] | length')" 0

echo 'nginx:'
domain=inplab.example
mkdir -p "$work/live/$domain" "$work/conf.d"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$domain" -addext "subjectAltName=DNS:$domain" \
  -keyout "$work/live/$domain/privkey.pem" -out "$work/live/$domain/fullchain.pem" 2>/dev/null
for name in acme inp-lab; do sed "s/__DOMAIN__/$domain/g" "$deploy/nginx/$name.conf" >"$work/conf.d/$name.conf"; done
# Some build machines have no IPv6 at all, and nginx will not start there with these.
[[ -e /proc/net/if_inet6 ]] || sed -i '/listen \[::\]/d' "$work"/conf.d/*.conf
node "$deploy/test/fake-web.mjs" &
fake_web=$!
check_live() { local code=0; "$deploy/check-live.sh" "$1" >"$work/log" 2>&1 || code=$?; echo "$code $(tail -n 1 "$work/log")"; }
# Asked until it answers: how long it takes to start depends on how busy the machine is.
curl --silent --output /dev/null --noproxy '*' --retry 60 --retry-delay 1 --retry-connrefused http://127.0.0.1:4200/
expect 'a full queue is not taken for a broken release' "$(check_live http://localhost:4200)" \
  '0 skipped: no test could be started, the limits are used up'
expect 'but a server that cannot answer is' "$(check_live http://127.0.0.1:4200)" '1 FAIL: starting a test was answered with 503'
docker run --detach --name "$nginx" --network host -v "$work/conf.d:/etc/nginx/conf.d:ro" \
  -v "$work/live:/etc/letsencrypt/live:ro" nginx:1.28 >/dev/null
get() {
  curl --silent --max-time 15 --noproxy '*' --resolve "$domain:443:127.0.0.1" --resolve "$domain:80:127.0.0.1" \
    --cacert "$work/live/$domain/fullchain.pem" "$@"
}
up=no
for _ in $(seq 30); do
  if get --fail --output /dev/null "https://$domain/"; then up=yes; break; fi
  sleep 0.5
done
expect 'starts' "$up" yes
[[ $up == yes ]] || { docker logs "$nginx" 2>&1 | tail -5; exit 1; }

expect 'sends http to https' "$(get --output /dev/null --write-out '%{http_code} %{redirect_url}' "http://$domain/runs")" "301 https://$domain/runs"
expect 'passes on who is asking, not who they say they are' \
  "$(get --header 'X-Forwarded-For: 8.8.8.8' "https://$domain/" | jq -r '"\(.host) \(.forwardedFor)"')" "$domain 127.0.0.1"
expect 'turns away other names' "$(curl --silent --insecure --noproxy '*' --resolve other.example:443:127.0.0.1 https://other.example/ || echo refused)" refused
expect 'refuses a large body' "$(head -c 20000 /dev/zero | get --output /dev/null --write-out '%{http_code}' --data-binary @- "https://$domain/api/runs")" 413
expect 'speaks HTTP/2 and asks for https from now on' \
  "$(get --head "https://$domain/" | tr -d '\r' | awk 'NR == 1 {v = $1} tolower($1) == "strict-transport-security:" {print v, $2}')" 'HTTP/2 max-age=31536000'
# The stream takes five seconds to end; the first message has to be there long before.
expect 'does not hold back live status' "$(get --no-buffer --max-time 2 "https://$domain/api/runs/1/events" | head -n 1 || true)" 'data: first'
codes=$(seq 200 | xargs -P 20 -I{} curl --silent --insecure --noproxy '*' --resolve "$domain:443:127.0.0.1" \
  --output /dev/null --write-out '%{http_code}\n' "https://$domain/" | sort | uniq -c | awk '{print $2}' | paste -sd' ')
expect 'slows down a flood' "$codes" '200 429'

((failures == 0)) || { echo "$failures check(s) failed" >&2; exit 1; }
