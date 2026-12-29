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

`proxy.conf.json` sends `/api` to `localhost:8080`, so the browser sees a
single origin and the API needs no CORS configuration at all.

```sh
npm run build   # production build, browser + SSR bundles
npm test        # Vitest unit tests
npm run e2e     # Playwright journey tests; needs the full stack running
```

## Pages

| Route | Render mode | What it does |
|---|---|---|
| `/` | **Build** | The form, and what the test does for those who do not know it yet: a bundled scenario, or any public URL plus the element to tap. Scenarios come from `/api/scenarios`, so the allow-list is never duplicated here. |
| `/inp` | **Build** | What INP is, for visitors. Dated facts with sources; Google plans to change how single-page apps are scored in May 2027. |
| `/fix-inp` | **Build** | How to fix a bad INP, step by step, with code. |
| `/privacy` | **Build** | What is stored and sent. Change it together with whatever does that. |
| `/runs/:id` | **Server** | The report, plus live status while the run is still going. |
| `/runs` | Client | The visitor's own runs with their medians. Which those are, only their browser's cookie says. |

Report pages render on the server so a shared link shows the measurement immediately,
before any JavaScript runs. The end-to-end suite asserts exactly that, by loading a report
with JavaScript disabled.

Any other address gets a page that says so, with status 404.

## Being found

- **`PageHead`** sets title, description, preferred address and what a shared link shows, from each
  route's `title` and `data`. A route marked `findable` is listed in `/sitemap.xml`.
- **Pages are built before anyone knows the domain**, so they carry a marker that `server.ts`
  replaces with `SITE_URL` in every response.
- **Reports are never indexed.** `/runs` and `/api` answer with `X-Robots-Tag: noindex`.
  `robots.txt` allows them on purpose: a crawler that may not ask never sees that header.
- **The form works on first paint but its buttons wait for the scripts**, and an address typed
  before that is kept.

## Counting visits

`VisitCounter` tells GoatCounter which kind of page was opened, such as `/runs/:id`, and when a
test starts. It sends the documented values itself instead of running a script from elsewhere, so
the content policy stays closed to other scripts. **It must never send an address or a run's id**:
whoever has a report's address can open it. Without `VISIT_COUNTER` it sends nothing.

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

Under the headline is a note in the worker's own words: what it is loading or tapping, and how
long the last tap took. It changes every few seconds, so it is not announced to screen readers;
the headline is.

Below that, short facts about INP slide past. They are deliberately about the **field metric**, and
the footer of every page says that this app reports lab interaction latency. They can be swiped and
paused, hold still while someone reads them, and start paused under reduced motion.

## Where state lives

Two root services built on signals, with no state library:

- **`TestFormStore`** holds the answers on the measure page, so leaving it or testing the same
  address again does not mean starting over. The tab's session storage keeps them through a
  refresh; they go when the tab does.
- **`RunsStore`** holds the run last opened, its live stream and the recent list. A running
  test keeps its place while you look elsewhere, and its row in the list updates with it.
  It also remembers the test this tab started, which is what the bar at the bottom of every other
  page leads back to until the results have been seen.

What only one component cares about, such as which finding is showing, stays a signal in that
component.

## Stopping a test

Whoever started a test can stop it, from its page or from the list. `mine` on a run says whether
the visitor is that person. The API goes by the same hashed address as the daily limit, so people
behind one shared address can stop each other's tests. Live updates go to everyone watching and
leave `mine` out; `RunsStore` carries it over.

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
