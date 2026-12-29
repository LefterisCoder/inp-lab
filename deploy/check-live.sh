#!/usr/bin/env bash
# Checks a running site the way a visitor would use it: opens it, tests a sample page, and reads
# the report. Needs curl and jq.
#
#   deploy/check-live.sh https://inplab.example
#
# Extra curl options, such as --resolve or --cacert, go in CURL_OPTIONS.
set -euo pipefail

site=${1:?usage: check-live.sh <address>}
wait_seconds=${WAIT_SECONDS:-300}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

read -ra curl_options <<<"${CURL_OPTIONS:-}"
request() { curl --silent --show-error --max-time 30 "${curl_options[@]}" "$@"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

request --fail "$site/" | grep -q '<app-root' || fail 'the home page did not load'
echo 'ok: the home page loads'

request --fail "$site/api/scenarios" | jq -e '.scenarios | length > 0' >/dev/null || fail 'the API did not answer'
echo 'ok: the API answers through the web server'

status=$(request --output "$work/created" --write-out '%{http_code}' --header 'content-type: application/json' \
  --data '{"url":"http://169.254.169.254/"}' "$site/api/runs")
[[ $status == 400 || $status == 429 ]] || fail "a private address was answered with $status"
echo 'ok: a private address is refused'

status=$(request --output "$work/created" --write-out '%{http_code}' --header 'content-type: application/json' \
  --data '{"scenario":"slow-menu","repeats":3}' "$site/api/runs")
# The queue is full, or this address has had its runs for the day. Neither is a broken release,
# but a 503 can also mean one, so that has to say it is about the queue.
if [[ $status == 429 ]] || { [[ $status == 503 ]] && grep -q 'queue is full' "$work/created"; }; then
  echo 'skipped: no test could be started, the limits are used up'
  exit 0
fi
[[ $status == 201 ]] || fail "starting a test was answered with $status"
id=$(jq -er '.id' "$work/created")

deadline=$((SECONDS + wait_seconds))
state=QUEUED
while ((SECONDS < deadline)); do
  sleep 2
  request --fail --output "$work/run" "$site/api/runs/$id" || continue
  state=$(jq -r '.status' "$work/run")
  [[ $state == QUEUED || $state == RUNNING ]] || break
done

case $state in
  COMPLETED) ;;
  # Other people's tests go first, and one of those can take longer than anyone waits here.
  QUEUED) echo 'skipped: the test is still waiting behind others'; exit 0 ;;
  *) fail "the test ended as $state: $(jq -r '.error // "no reason given"' "$work/run")" ;;
esac

jq -e '.report.environment.chromiumSandbox == true' "$work/run" >/dev/null || fail "Chromium's sandbox was not on"
jq -e '[.report.summary.topScripts[].functionName] | index("openMenu") != null' "$work/run" >/dev/null \
  || fail 'the slow script was not found'
request --fail "$site/runs/$id" | grep -q 'Lab interaction latency' || fail 'the report page is not rendered'
echo "ok: a test ran, median $(jq '.report.summary.latencyMs.median' "$work/run") ms"
