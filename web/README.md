# INP Lab web

Angular 22 UI: submit a run, watch it live, read the report.

Standalone components, signals, **zoneless** (there is no `zone.js` dependency at all),
and server-side rendering for report pages.

## Running

The UI needs the API, so the normal way to run it is the whole stack from the repository
root:

```sh
docker compose up -d --build
open http://127.0.0.1:4200
```

For UI work, run the dev server against the stack's API instead:

```sh
docker compose up -d db rabbitmq api worker
cd web && npm start        # http://localhost:4200
```

`proxy.conf.json` sends `/api` and `/actuator` to `localhost:8080`, so the browser sees a
single origin and the API needs no CORS configuration at all.

```sh
npm run build   # production build, browser + SSR bundles
npm test        # Vitest unit tests
npm run e2e     # Playwright journey tests; needs the full stack running
```

## Pages

| Route | Render mode | What it does |
|---|---|---|
| `/` | Client | The form: a bundled scenario, or any public URL plus the element to tap. Scenarios come from `/api/scenarios`, so the allow-list is never duplicated here. |
| `/runs/:id` | **Server** | The report, plus live status while the run is still going. |
| `/runs` | Server | Recent runs with their medians. |

Report pages render on the server so a shared link shows the measurement immediately,
before any JavaScript runs. The end-to-end suite asserts exactly that, by loading a report
with JavaScript disabled.

## Live status

`GET /api/runs/{id}/events` is a Server-Sent Events stream. The API opens it with the run's
current state, so the page needs no separate initial fetch and there is no gap where an
early transition could be missed.

- **The stream is browser-only.** `EventSource` does not exist during server-side
  rendering, and a server render has to finish rather than wait on a socket.
- **The effect watches the status, not the whole run.** A repeated snapshot at the same
  status would otherwise tear the connection down and open a new one.
- **A dropped socket re-reads the run.** `EventSource` reconnects by itself, but a status
  change that happened while it was down would be missed, so the page refetches.
- **Polling stays the fallback.** `GET /api/runs/{id}` is always authoritative, which is
  what makes the API's in-memory stream registry safe for a single instance.

## While a run is measuring

The loading screen is a ring with one piece per tap, or one per element while a scan looks
for the slowest. Which piece is lit comes from real progress events, never a timer. Until the
first event arrives — the opening seconds, or a page loaded mid-run, since progress is
live-only — the ring stays empty rather than claiming taps are finished.

Underneath it rotates facts about INP. They are deliberately about the **field metric**,
and each one sits above a line repeating that this run reports lab interaction latency
instead. The panel is not a live region: announcing a new fact every nine seconds would
talk over the run's actual progress, and rotation stops entirely under reduced motion.

## Things worth knowing

- **Angular's SSR engine validates the `Host` header** as protection against server-side
  request forgery, and rejects anything not on its allow-list — including `127.0.0.1`.
  `ALLOWED_HOSTS` configures it; set it to the real domain on deployment.
- **The SSR server proxies `/api`** so the browser has one origin. It streams responses
  rather than buffering them, because SSE must arrive as it is produced. nginx takes this
  job over in milestone 4.
- **The server bundle is self-contained** — it imports only Node built-ins, so the runtime
  image carries no `node_modules`.
- **Hydration refetches the report once.** The server fetched it from `http://api:8080`
  and the browser asks for `/api/...`, so the transfer cache keys differ. One extra request
  on a page that is already rendered; not worth an origin-mapping layer yet.
