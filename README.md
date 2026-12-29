<img src="web/public/logo.svg" alt="" width="72" height="72">

# INP Lab

Shows **why** a web interaction is slow. Pick a page and an interaction — "tap the menu" —
and it replays that interaction in Chromium under CPU and network throttling, then reports
how long the page took to respond, which scripts were responsible, and what moved on screen.

Results are called **lab interaction latency**, never INP: INP is a field metric collected
from real visits, while this is one scripted interaction on a synthetic device profile.

## Status

| Milestone | State |
|---|---|
| 1. Runner in Docker, with tests and CI | **done** |
| 2. API, database and job queue via `docker compose up` | **done** |
| 3. Angular UI: submit form, live status, report page | **done** |
| 4. Automatic deployment and a public demo | ready to deploy, see [`deploy/`](deploy/); no server yet |
| 5. Any public URL, with quotas | **done** — billing still to come |

## Run the whole stack

```sh
docker compose up -d --build
```

Then open **http://127.0.0.1:4200**, pick "tap the menu", and watch the run go
`QUEUED → RUNNING → COMPLETED` live before landing on its report.

That command starts PostgreSQL, RabbitMQ, the API, two measurement workers and the UI.
To queue a run without the UI:

```sh
curl -X POST http://127.0.0.1:8080/api/runs \
  -H 'content-type: application/json' \
  -d '{"scenario":"slow-menu","repeats":3}'

curl http://127.0.0.1:8080/api/runs/<id>
```

Or measure any public page. Leave the selector out and the run scans the page, tapping
each interactive element once and then measuring the slowest properly — so the report
tells you which element is the problem rather than you having to know:

```sh
curl -X POST http://127.0.0.1:8080/api/runs \
  -H 'content-type: application/json' \
  -d '{"url":"https://www.wikipedia.org/"}'

# or time one element you already care about
curl -X POST http://127.0.0.1:8080/api/runs \
  -H 'content-type: application/json' \
  -d '{"url":"https://www.wikipedia.org/","selector":"#searchInput"}'
```

A run takes about 20 seconds. Or check the whole chain at once:

```sh
node scripts/smoke.mjs
```

| Service | Address | Notes |
|---|---|---|
| UI | http://127.0.0.1:4200 | Server-rendered report pages |
| API | http://127.0.0.1:8080 | `/api/runs`, `/api/scenarios`, `/actuator/health` |
| RabbitMQ management | http://127.0.0.1:15672 | user and password `inplab` / `inplab-local-dev` |
| PostgreSQL | `127.0.0.1:55432` | **not** 5432, so it cannot clash with another project |

All ports are bound to loopback. Credentials are local-only defaults; override them with a
`.env` file (see `.env.example`).

## Run just the runner

The runner works on its own, with no database or queue:

```sh
cd runner
npm install
npx playwright install chromium
npm run scenario -- --scenario slow-menu
npm run scenario -- --list
```

## Layout

| Path | What it is |
|---|---|
| [`runner/`](runner/) | Node + TypeScript + Playwright. Measures one interaction and emits a JSON report. Runs as a CLI or as a queue worker. |
| [`api/`](api/) | Spring Boot 4 + PostgreSQL + RabbitMQ. Accepts runs, stores reports. |
| [`web/`](web/) | Angular 22 UI: standalone, signals, zoneless, SSR for report pages. |
| [`deploy/`](deploy/) | Server setup, nginx, and the script that puts a commit live or takes it back. |
| [`scripts/smoke.mjs`](scripts/smoke.mjs) | End-to-end check against a running stack. |

## How it fits together

```
browser ──► POST /api/runs ──► runs table (QUEUED) ──► inp-lab.runs queue
   ▲                                                          │
   │                                          worker measures it in Chromium
   │  Server-Sent Events                                      │
   └──── API ◄── runs table (RUNNING, COMPLETED) ◄── inp-lab.run-events
```

The API never runs Chromium and never touches the Docker socket; the worker never touches
the database. See [`api/README.md`](api/README.md) for the delivery guarantees,
[`runner/README.md`](runner/README.md) for what the report means, and
[`web/README.md`](web/README.md) for how live status works.

## Ground rules

- The public demo tests any public page, as well as the samples this project hosts.
- **A public server is stricter than a laptop.** Pages cannot reach the server's own addresses,
  can only use ports 80 and 443, and a run that transfers more than 500 MB is stopped. The API
  refuses to start on a public host that does not say what its addresses are.
- Runs and their reports are deleted after 30 days.
- **Chromium's sandbox stays on.** Never `--no-sandbox`, never `--privileged`. The worker
  runs as a non-root user with every capability dropped, using a seccomp profile that
  re-allows only the three syscalls the sandbox needs. A test asserts the shipped code
  cannot disable it, and CI proves the hardened container still runs while Docker's default
  profile still blocks it.
- One measurement at a time per worker, repeated, reported as a median. `WORKERS` sets how many
  workers there are; `compose.yaml` says what more of them does to the numbers.
- **A user-supplied URL is resolved and checked before it is loaded**, and refused if any
  address is loopback, private, link-local, carrier-grade NAT, multicast or reserved. The
  browser's only way out is a proxy inside the worker (`runner/src/egress.ts`) that applies the
  same check to every connection, whatever made it: a script, a frame, a redirect, or the page
  moving itself. The check and the connection share one lookup, so a name cannot be public for
  the one and private for the other. The browser also runs on a network with no route to the
  database, API or UI, so page scripts cannot reach them even by name.
- **Every run is rate limited**: a queue-depth cap, a daily allowance and a burst ceiling
  per caller, checked inside the insert's transaction behind an advisory lock. Callers are
  identified by a salted hash — raw addresses are never stored — and `X-Forwarded-For` is
  believed only from a configured proxy, so nobody can mint identities to get around it.
- No client or employer code, URLs or data.
