# INP Lab API

Accepts measurement runs, queues them for a worker, and stores the reports.

Spring Boot 4.2 on Java 21, PostgreSQL 18, RabbitMQ 4.

## Running

The API needs PostgreSQL and RabbitMQ, so the normal way to run it is the whole stack
from the repository root:

```sh
docker compose up -d --build
curl http://127.0.0.1:8080/actuator/health
```

To run it from an IDE instead, start just its dependencies and use the defaults in
`application.yml` (`localhost:55432` and `localhost:5672`):

```sh
docker compose up -d db rabbitmq
mvn spring-boot:run
```

```sh
mvn verify   # integration tests against real Postgres and RabbitMQ via Testcontainers
```

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/runs` | Queue a run. Either `{"scenario": "..."}` or `{"url": "...", "selector": "..."}`, plus optional `throttling` and `repeats`. |
| `GET` | `/api/runs/{id}` | One run, with the full report once it has completed. |
| `GET` | `/api/runs?limit=20` | Recent runs with their median, without the report bodies. |
| `GET` | `/api/scenarios` | What the UI may offer: scenarios, throttling profiles and defaults. |
| `GET` | `/actuator/health` | Liveness and readiness. |

```sh
curl -X POST http://127.0.0.1:8080/api/runs \
  -H 'content-type: application/json' \
  -d '{"scenario":"slow-menu","repeats":3}'
```

A run moves `QUEUED → RUNNING → COMPLETED | FAILED`. Poll `GET /api/runs/{id}` until it is
one of the last two. Live updates over SSE belong to milestone 3.

### Two kinds of target

A run names **either** a bundled scenario **or** a URL with a CSS selector — never both,
and the database enforces that too. Scenario names are checked against an allow-list that
mirrors the runner's registry; the smoke test compares the two so they cannot drift apart.

A URL is resolved here and refused if any address is private, loopback, link-local,
carrier-grade NAT, multicast or reserved, so a bad address costs a 400 rather than a
worker. `UrlGuard` is a deliberate duplicate of the runner's guard: the worker checks
again, because it is the worker that actually opens the browser, and it is the address
validated there that gets pinned into Chromium's resolver.

**Not yet built: per-IP quotas and rate limits.** Each run costs about twenty seconds of a
CPU core, one at a time, so this must not be exposed publicly until milestone 4 adds them.

## How a run flows

```
POST /api/runs ──► runs table (QUEUED) ──► inp-lab.runs queue
                                                  │
                                           worker measures it
                                                  │
     runs table (COMPLETED) ◄── inp-lab.results ◄──┘
```

The API never runs Chromium and never touches the Docker socket. It owns the database;
the worker owns the browser. Both declare the same RabbitMQ topology, which is ordinary
AMQP practice and means neither has to start first.

- **Insert and publish share a transaction.** A broker that refuses the job rolls back the
  row, so there is never a run that nothing will pick up.
- **Results are idempotent.** Terminal updates are guarded on a non-terminal status
  (`WHERE status IN ('QUEUED','RUNNING')`), so a redelivered result changes nothing.
- **Jobs that keep failing are dead-lettered** to `inp-lab.runs.dlq` rather than
  redelivered forever.
- **Runs that never report back are failed** by a sweep after `inplab.run-timeout`
  (10 minutes), so a worker that dies mid-measurement cannot leave a run queued forever.

## Schema

One table, `runs`, created by Flyway (`src/main/resources/db/migration`). The report is
stored as `jsonb` so report v1 stays queryable without pinning the API to its shape. Two
check constraints encode the promises the API makes: a `COMPLETED` run always has a
report, and a `FAILED` run always has a reason.

## Notes on Spring Boot 4

Boot 4 split `spring-boot-autoconfigure` into per-technology modules, which changes what
a project must depend on:

- `flyway-core` alone does nothing — the autoconfiguration lives in
  `spring-boot-starter-flyway`.
- `spring-boot-starter-amqp` is now the **AMQP 1.0** client. The classic AMQP 0.9.1
  client, with `RabbitTemplate` and `@RabbitListener`, is `spring-boot-starter-rabbitmq`.
  This project uses the classic one, because the Node worker speaks 0.9.1 via amqplib.
- Jackson is version 3, so the imports are `tools.jackson.databind.*` and the AMQP
  converter is `JacksonJsonMessageConverter`.
- Boot no longer manages Testcontainers versions, so its BOM is imported explicitly, and
  Testcontainers 2 renamed its modules to `testcontainers-postgresql` and friends.
