# INP Lab

Shows **why** a web interaction is slow. Pick a page and an interaction — "tap the menu" —
and it replays that interaction in Chromium under CPU and network throttling, then reports
how long the page took to respond, which scripts were responsible, and what moved on screen.

Results are called **lab interaction latency**, never INP: INP is a field metric collected
from real visits, while this is one scripted interaction on a synthetic device profile.

## Status

| Milestone | State |
|---|---|
| 1. Runner in Docker, with tests and CI | **in progress** — runner, tests and CI are here |
| 2. API, database and job queue via `docker compose up` | not started |
| 3. Angular UI: submit form, live status, report page | not started |
| 4. Automatic deployment and a public demo | not started |
| 5. Any public URL, with quotas and billing | not started |

## Layout

| Path | What it is |
|---|---|
| [`runner/`](runner/) | Node + TypeScript + Playwright. Measures one interaction and emits a JSON report. |
| `api/` | Spring Boot, PostgreSQL, RabbitMQ. Not started. |
| `web/` | Angular: standalone, signals, zoneless, SSR for reports. Not started. |

## Try it

```sh
cd runner
npm install
npx playwright install chromium
npm run scenario -- --scenario slow-menu
```

See [`runner/README.md`](runner/README.md) for what the report means, how attribution and
layout shift are measured, and how to run it in Docker.

## Ground rules

- The public demo only tests sample pages this project hosts.
- **Chromium's sandbox stays on.** Never `--no-sandbox`, never `--privileged`. A test
  asserts the shipped code cannot disable it, and CI proves the hardened container still
  runs while Docker's default profile still blocks it.
- One measurement at a time per worker, repeated, reported as a median.
- Before any user-supplied URL is accepted: block private address ranges including after
  redirects, then add rate limits and timeouts. Until then the runner takes scenario names
  rather than URLs.
- No client or employer code, URLs or data.
