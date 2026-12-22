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
| 3. Angular UI: submit form, live status, report page | not started |
| 4. Automatic deployment and a public demo | not started |
| 5. Any public URL, with quotas and billing | not started |

## Run the whole stack

```sh
docker compose up -d --build
```

That starts PostgreSQL, RabbitMQ, the API and one measurement worker. Then queue a run:

```sh
curl -X POST http://127.0.0.1:8080/api/runs \
  -H 'content-type: application/json' \
  -d '{"scenario":"slow-menu","repeats":3}'

curl http://127.0.0.1:8080/api/runs/<id>
```

A run takes about 20 seconds. Or check the whole chain at once:

```sh
node scripts/smoke.mjs
```

There is no web UI yet — that is milestone 3.

| Service | Address | Notes |
|---|---|---|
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
| `web/` | Angular: standalone, signals, zoneless, SSR for reports. Not started. |
| [`scripts/smoke.mjs`](scripts/smoke.mjs) | End-to-end check against a running stack. |

## How it fits together

```
POST /api/runs ──► runs table (QUEUED) ──► inp-lab.runs queue
                                                  │
                                    worker measures it in Chromium
                                                  │
     runs table (COMPLETED) ◄── inp-lab.results ◄──┘
```

The API never runs Chromium and never touches the Docker socket; the worker never touches
the database. See [`api/README.md`](api/README.md) for the delivery guarantees and
[`runner/README.md`](runner/README.md) for what the report means.

## Ground rules

- The public demo only tests sample pages this project hosts.
- **Chromium's sandbox stays on.** Never `--no-sandbox`, never `--privileged`. The worker
  runs as a non-root user with every capability dropped, using a seccomp profile that
  re-allows only the three syscalls the sandbox needs. A test asserts the shipped code
  cannot disable it, and CI proves the hardened container still runs while Docker's default
  profile still blocks it.
- One measurement at a time per worker, repeated, reported as a median.
- Before any user-supplied URL is accepted: block private address ranges including after
  redirects, then add rate limits and timeouts. Until then both the runner and the API take
  scenario names rather than URLs, and the smoke test checks the two lists agree.
- No client or employer code, URLs or data.
