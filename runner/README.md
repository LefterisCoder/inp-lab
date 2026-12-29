# INP Lab runner

Replays one interaction on a page in throttled Chromium and reports how long the page
took to respond, which scripts were responsible, and what moved on screen.

## What it measures, and what it is not

The headline number is **lab interaction latency**: the duration of the browser's
[Event Timing](https://developer.mozilla.org/docs/Web/API/PerformanceEventTiming) entry
for the interaction, measured under deliberate CPU and network throttling.

It is **not INP**. INP is a field metric, gathered from real visits on real devices over a
whole page lifetime. This is one scripted interaction on one synthetic device profile.
Treat it as a diagnosis of *why* an interaction is slow, not as a score.

## Quick start

```sh
npm install
npx playwright install chromium   # only needed outside the container
npm run scenario -- --scenario slow-menu
```

```
Lab interaction latency over 5 runs: median 208 ms (min 208, p75 216, max 216)
  Phases (first measured run): input delay 18 ms, processing 187.7 ms, presentation 10.3 ms

Scripts blamed for the interaction:
  184 ms  openMenu  /slow-menu/menu.js  [BUTTON#menu-toggle.onclick], 2.3 ms forced layout

Layout shift (CLS, as the metric counts it): median 0
Shift caused by the interaction (excluded from CLS): median 0.0498
```

Absolute numbers depend on the machine; the comparisons between scenarios do not.

### Options

| Option | Meaning |
|---|---|
| `--scenario <name>` | Which page and interaction to replay. Required for the CLI. |
| `--throttling <name>` | `mobile-slow-4g` (default), or any other phone and connection; `--list` names them all |
| `--repeats <n>` | Measured runs, reported as a median. Default 5. |
| `--warmups <n>` | Runs discarded before measuring. Default 1. |
| `--out <path>` | Write the JSON report to a file. |
| `--json` | Print only JSON to stdout, nothing to stderr. |
| `--list` | List the scenarios and throttling profiles. |

## Scenarios

The command line takes **scenario names, not URLs**: pages this project hosts itself, served
from `fixtures/` on a loopback-only port. URLs come in through the queue, see
[Worker mode](#worker-mode).

| Scenario | What it shows |
|---|---|
| `slow-menu` | An expensive click handler. High latency, blamed on `menu.js`. |
| `fast-menu` | The same interaction written well. The control. |
| `late-shift` | A fast handler, but a banner that arrives late and counts as CLS. |

## How a run works

1. Launch Chromium once, with its own sandbox on.
2. For each repeat, in sequence — never in parallel, because concurrent pages would share
   the same throttled CPU budget and make the throttling meaningless:
   - open a fresh browser context, so no cache or JIT state carries over;
   - apply CPU and network throttling over CDP *before* navigating;
   - install `PerformanceObserver`s for `event`, `long-animation-frame` and `layout-shift`
     before any page script runs;
   - load the page, let it settle, mark the time, dispatch the tap;
   - wait quietly long enough for late shifts to land, then read the observers.
3. Discard the warm-up runs and report the median of the rest.

## Reading the report

### Latency and its phases

`inputDelayMs` is the wait before the handler ran, `processingMs` is the handler itself,
and `presentationMs` is the wait for the next frame on screen. They sum to the total, so
they show whether the fix belongs in the handler or somewhere else.

Chromium only reports event-timing entries at or above a **16 ms threshold**, the lowest it
accepts. A genuinely fast interaction produces no entry at all, so `latencyMs` is `null`
and `runsBelowThreshold` counts those runs. That is reported honestly rather than filled
in with a zero.

### Which scripts are to blame

Attribution comes from
[Long Animation Frames](https://developer.chrome.com/docs/web-platform/long-animation-frames),
which name the source URL, function and invoker for scripts in any frame over 50 ms. Every
frame overlapping the interaction window is merged and ranked by time spent.

Frames under 50 ms are never reported, so a fast interaction legitimately blames nothing.
The report says so explicitly instead of implying nothing ran.

### Two layout-shift numbers

| Field | Meaning |
|---|---|
| `clsOfficial` | CLS exactly as the metric defines it: session windows, and any shift within 500 ms of input excluded by the browser. |
| `shiftAfterInteraction` | Every shift starting after the interaction, **including** the ones CLS excludes. |

A menu that shoves the page down when tapped scores **0** official CLS, because the browser
attributes the shift to recent input. That is correct for the metric and useless for
diagnosis, so both numbers are reported. In `slow-menu` the first is 0 and the second is
about 0.05; `late-shift` has a banner arriving after the 500 ms window and so scores on both.

## Running in Docker

```sh
docker build -t inp-lab-runner .

docker run --rm --init \
  --user pwuser \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --security-opt seccomp=docker/seccomp-chromium.json \
  --shm-size=1g \
  inp-lab-runner --scenario slow-menu --repeats 3
```

**Chromium's sandbox stays on, and the container is never privileged.** Playwright turns
the sandbox off silently when `chromiumSandbox` is false, so the runner sets it explicitly
and a test asserts that nothing in the shipped code ever disables it.

Making that work under `--cap-drop ALL` needs a seccomp profile: Docker's default allows
`clone(CLONE_NEWUSER)`, `unshare` and `chroot` only for containers holding `CAP_SYS_ADMIN`
or `CAP_SYS_CHROOT`. [`docker/README.md`](docker/README.md) explains the profile, which
re-allows exactly those three syscalls and nothing else. CI asserts both directions: the
scenario runs under the custom profile, and still fails with `No usable sandbox!` under
Docker's default — so the profile is demonstrably necessary rather than cargo cult.

### Hosts that block user namespaces

Chromium's sandbox is built on unprivileged user namespaces, and some hosts refuse them.
Ubuntu 24.04 — including GitHub's runners — ships
`kernel.apparmor_restrict_unprivileged_userns=1`, so a sandboxed Chromium started directly
on such a host fails with `No usable sandbox!` even though the container above works fine.
The fix is to permit that kernel feature (`sudo sysctl -w
kernel.apparmor_restrict_unprivileged_userns=0`), which is what CI does for the host-based
browser tests. The sandbox itself is never turned off.

## Worker mode

The same code also runs as a queue worker for the API, measuring jobs instead of taking
command-line arguments:

```sh
npm run worker                      # needs RabbitMQ; see the root README
```

The worker takes one job at a time (`prefetch(1)`), because concurrent measurements would
share the throttled CPU budget. It declares the same RabbitMQ topology the API declares, so
neither service has to start first. A job whose scenario name it does not recognise comes
back to the API as a failed run with a reason, rather than disappearing into the
dead-letter queue — that way an allow-list that has drifted shows up immediately.

### What a page may reach

Chromium's only way out is a proxy inside the worker (`src/egress.ts`). It refuses private
addresses whatever asks for them. A public server restricts it further:

| Variable | Default | Meaning |
|---|---|---|
| `OWN_ADDRESSES` | none | This server's public addresses or CIDR blocks, which pages may not reach |
| `ALLOWED_PORTS` | any | The only ports a page may connect to, such as `80,443` |
| `MAX_RUN_TRAFFIC_MB` | 500 | What one run may transfer in all, both ways, before it is stopped |

A value that makes no sense stops the worker from starting, rather than being ignored.

## Tests

```sh
npm run typecheck     # tsc --noEmit
npm test              # unit tests, no browser
npm run test:browser  # real Chromium, about 11 minutes
```

The browser tests assert relationships, not timings: `slow-menu` is at least twice
`fast-menu`, an old phone is at least half again as slow as an everyday one, `openMenu` is blamed, and
`late-shift` registers official CLS. Absolute thresholds would be flaky across machines.

## Scanning a page

Given a URL with no selector, the run works out for itself what is worth tapping:

1. Load the page and collect every visible interactive element — buttons, `summary`,
   inputs, `[role=button]`, `[aria-expanded]`, in-page anchors. Capped at ten.
2. Tap each one once, in a fresh browser context, and rank them.
3. Measure the slowest properly, with the full repeats, so the median and the script
   attribution describe the element that actually hurts.

The report lists every element it tried, slowest first, with the one it settled on marked.
Only elements a tap would land on get one of the ten places; one behind an overlay or in a
closed menu does not. A cookie dialog that is in the way is hidden, never answered, and the
report says so in `consentHidden`: scripts that wait for consent will not have run.

Each carries a picture of itself, outlined in its page just before the tap.

A server-rendered app's links load a page until its scripts take over, so a tap that comes
too early can leave a page that would normally route in the browser. A repeat that does is
tried again twice; if it still leaves, the next slowest element is measured instead.

**Links to another site are skipped**, because tapping one times a page load rather than
an interaction. Same-origin links are kept and tried, capped at five so a content site's
navigation does not crowd out its buttons.

Whether a link actually left the page is decided **after** the tap, not guessed from its
href. The run stamps the document before tapping and checks the stamp afterwards:

| Stamp | URL | Verdict |
|---|---|---|
| gone | changed | the document reloaded — skipped, there is no interaction to time |
| survived | changed | a **route change**, handled in the browser: a real interaction |
| survived | unchanged | an ordinary in-page interaction |

That matters for single-page apps, where route links are usually the heaviest interaction
on the page. Guessing from the href would have discarded every one of them.

### What a single-page app means for the metrics

In Google's official scores, INP and CLS do **not** reset when a route changes (experimental
ones that do were added in October 2026): the document never
unloads, so interactions and shifts on a later route keep counting toward the address the
visitor first landed on. One slow route can define the score of a page that was never
itself slow.

So a scan does not stop at the page it was given. When a tap opens a route, up to three such
routes are searched as well, three elements each, skipping what the page already showed and
stopping once the scan has taken eight minutes. A
route is entered by tapping what leads to it, every time: its own address may not work, or may
show something else. What lies further in, such as a page behind a form, is not reached.

A single probe is noisy, so whichever element comes out slowest is tapped once more, up to three
times over, and the quicker tap counts. Probes only decide *which* element to look at. Where two are
equally slow, the one that also moves the page wins, since that is the more interesting of
the two.

## Stopping a run

`PUT /api/runs/{id}/stop` marks a run stopped and tells every worker through the `inp-lab.control`
fanout exchange. The one measuring it closes the browser and takes the next job; a run still in
the queue is skipped when its turn comes.

## Sites that keep bots out

Some protections let the page through but answer its scripts with a check for bots. The page then
looks right and does nothing, and every tap on it is quick. When at least half of a site's own
scripts come back as HTML the run fails and says so. Nothing is done to get past the check.

## Known limits

- One interaction per element, always a tap. No typing, scrolling or multi-step journeys.
- Attribution stops at the function named by the browser; there is no source-map support,
  so a minified bundle will blame minified names.
- Network throttling shapes throughput and latency, but does not simulate packet loss.
- Numbers are only roughly comparable between machines. Each run scores the host first and
  adjusts the CPU slowdown, so a phone means about the same speed everywhere, but a host slower
  than the phone cannot be sped up. The report says so in `environment.slowerThanDevice`.
