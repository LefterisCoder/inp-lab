#!/usr/bin/env node
// End-to-end check against a running stack:  docker compose up -d --build
//   node scripts/smoke.mjs
//
// Asserts the whole chain works: the API accepts a run, the worker measures it in a
// sandboxed container, and the report comes back stored and queryable.
import { execFileSync } from 'node:child_process';

const baseUrl = process.env.API_URL ?? 'http://127.0.0.1:8080';
const webUrl = process.env.WEB_URL ?? 'http://127.0.0.1:4200';
const scenario = process.env.SMOKE_SCENARIO ?? 'slow-menu';
const repeats = Number(process.env.SMOKE_REPEATS ?? '3');

let failures = 0;

function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok    ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
    failures += 1;
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth(timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/actuator/health`);
      if (response.ok && (await response.json()).status === 'UP') return true;
    } catch {
      // Still starting.
    }
    await wait(2000);
  }
  throw new Error(`the API never became healthy at ${baseUrl}`);
}

/**
 * The API keeps its own allow-list so it can reject a bad scenario without waking a
 * worker. This proves that list still matches the runner's registry.
 */
function runnerCatalog() {
  const output = execFileSync(
    'docker',
    ['compose', 'exec', '-T', 'worker', 'node', 'src/cli.ts', '--catalog'],
    { encoding: 'utf8' },
  );
  return JSON.parse(output);
}

/** Says whose run it is, as a browser would. */
let cookie = '';

async function getJson(path, init) {
  const response = await fetch(`${baseUrl}${path}`, { headers: { cookie }, ...init });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

async function pollUntilSettled(id, timeoutMs = 300_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { body } = await getJson(`/api/runs/${id}`);
    if (body?.status === 'COMPLETED' || body?.status === 'FAILED') return body;
    await wait(3000);
  }
  throw new Error(`run ${id} never settled`);
}

async function main() {
  console.log(`Waiting for ${baseUrl} ...`);
  await waitForHealth();
  console.log('API is healthy.\n');

  console.log('Catalog agrees with the runner:');
  const apiCatalog = (await getJson('/api/scenarios')).body;
  const runner = runnerCatalog();
  check(
    'scenario names match',
    JSON.stringify(apiCatalog.scenarios.map((s) => s.name)) ===
      JSON.stringify(runner.scenarios.map((s) => s.name)),
    `api=${apiCatalog.scenarios.map((s) => s.name).join()} runner=${runner.scenarios.map((s) => s.name).join()}`,
  );
  check(
    'throttling names match',
    JSON.stringify(apiCatalog.throttling.map((t) => t.name)) ===
      JSON.stringify(runner.throttling.map((t) => t.name)),
  );

  console.log('\nRejects input that is not on the allow-list:');
  check('a URL is refused', (await getJson('/api/runs', postJson({ scenario: 'https://example.com' }))).status === 400);
  check('an unknown profile is refused', (await getJson('/api/runs', postJson({ scenario, throttling: 'turbo' }))).status === 400);
  check('an out-of-range repeat count is refused', (await getJson('/api/runs', postJson({ scenario, repeats: 99 }))).status === 400);

  console.log(`\nMeasuring ${scenario} (${repeats} repeats):`);
  const createResponse = await fetch(`${baseUrl}/api/runs`, postJson({ scenario, repeats }));
  cookie = createResponse.headers.get('set-cookie')?.split(';')[0] ?? '';
  const created = { status: createResponse.status, body: await createResponse.json() };
  check('the run is accepted', created.status === 201, `HTTP ${created.status}`);
  check(
    'the reply says what is left of the allowance',
    createResponse.headers.get('x-ratelimit-limit') !== null &&
      createResponse.headers.get('x-ratelimit-remaining') !== null,
    `limit ${createResponse.headers.get('x-ratelimit-limit')}, remaining ${createResponse.headers.get('x-ratelimit-remaining')}`,
  );
  check('it starts queued', created.body?.status === 'QUEUED');

  const settled = await pollUntilSettled(created.body.id);
  check('it completes', settled.status === 'COMPLETED', settled.error ?? '');
  if (settled.status !== 'COMPLETED') {
    return;
  }

  const { report } = settled;
  const summary = report.summary;
  check('the report is version 6', report.reportVersion === 6);
  check(
    'the measured element was photographed',
    typeof report.elementScreenshot === 'string' &&
      report.elementScreenshot.startsWith('data:image/jpeg;base64,'),
    `${report.elementScreenshot === null ? 'null' : 'present'}`,
  );
  check('it is labelled as a lab measurement', report.metric.label === 'lab interaction latency');
  check('it ran in a container', report.environment.inContainer === true);
  check("Chromium's sandbox was on", report.environment.chromiumSandbox === true);
  check('the repeat count is honoured', summary.repeats === repeats);
  check(
    'the latency is high enough to be credible',
    summary.latencyMs?.median > 50,
    `median ${summary.latencyMs?.median} ms`,
  );
  check(
    'a script is blamed',
    summary.topScripts.some((s) => s.functionName === 'openMenu'),
    summary.topScripts[0] ? `${summary.topScripts[0].functionName} ${summary.topScripts[0].durationMs} ms` : 'none',
  );
  check(
    'the shift CLS excludes is still reported',
    summary.clsOfficial.median === 0 && summary.shiftAfterInteraction.median > 0.01,
    `cls=${summary.clsOfficial.median} afterInteraction=${summary.shiftAfterInteraction.median}`,
  );

  const list = (await getJson('/api/runs?limit=5')).body;
  check('the run appears in the listing', list.some((run) => run.id === created.body.id));
  const strangers = (await getJson('/api/runs?limit=100', { headers: {} })).body;
  check('nobody else sees it there', strangers.length === 0);
  check('the listing carries the median but not the whole report', list[0].medianLatencyMs > 0 && list[0].report === undefined);

  console.log('\nThe UI serves it:');
  check('the form page responds', (await fetch(webUrl)).ok);
  check('the API is reachable through the web origin', (await fetch(`${webUrl}/api/scenarios`)).ok);

  // No browser involved, so this only passes if the route really is rendered on the
  // server: a shared report link has to be readable before any JavaScript runs.
  const html = await (await fetch(`${webUrl}/runs/${created.body.id}`)).text();
  check('the report page is server-rendered', html.includes('Lab interaction latency'));
  check(
    'the median is already in the server-rendered markup',
    html.includes(String(Math.trunc(summary.latencyMs.median))),
    `looking for ${Math.trunc(summary.latencyMs.median)}`,
  );
  check('the server-rendered page blames the script', html.includes('openMenu'));
}

function postJson(body) {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

main()
  .then(() => {
    console.log(failures === 0 ? '\nSmoke test passed.' : `\nSmoke test FAILED: ${failures} check(s).`);
    process.exitCode = failures === 0 ? 0 : 1;
  })
  .catch((error) => {
    console.error(`\nSmoke test errored: ${error.message}`);
    process.exitCode = 1;
  });
