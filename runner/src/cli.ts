import { realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { formatReport } from './format.ts';
import { measureScenario } from './measure.ts';
import { buildReport } from './report.ts';
import { findScenario, SCENARIO_NAMES, SCENARIOS } from './scenarios.ts';
import { fixtureTarget } from './targets.ts';
import { startFixtureServer } from './server.ts';
import { findThrottling, THROTTLING_NAMES, THROTTLING_PROFILES } from './throttling.ts';

const optionsSchema = z.object({
  scenario: z.enum(SCENARIO_NAMES as [string, ...string[]]),
  throttling: z.enum(THROTTLING_NAMES as [string, ...string[]]).default('mobile-slow-4g'),
  repeats: z.coerce.number().int().min(1).max(25).default(5),
  warmups: z.coerce.number().int().min(0).max(5).default(1),
  out: z.string().optional(),
  json: z.boolean().default(false),
});

const USAGE = `inp-lab runner

Usage:
  node src/cli.ts --scenario <name> [options]

Options:
  --scenario <name>    ${SCENARIO_NAMES.join(' | ')}
  --throttling <name>  ${THROTTLING_NAMES.join(' | ')}   (default: mobile-slow-4g)
  --repeats <n>        measured runs, reported as a median (default: 5)
  --warmups <n>        discarded runs before measuring (default: 1)
  --out <path>         write the JSON report to this path
  --json               print the JSON report to stdout
  --list               list scenarios and throttling profiles
  --catalog            print the scenarios and profiles as JSON
  --help               show this message
`;

export async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      scenario: { type: 'string' },
      throttling: { type: 'string' },
      repeats: { type: 'string' },
      warmups: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'boolean' },
      list: { type: 'boolean' },
      catalog: { type: 'boolean' },
      help: { type: 'boolean' },
    },
    allowPositionals: false,
  });

  if (values.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (values.list) {
    process.stdout.write(listing());
    return 0;
  }
  if (values.catalog) {
    // Machine-readable twin of --list. The compose smoke test compares this against the
    // API's /api/scenarios so the two allow-lists cannot drift apart unnoticed.
    process.stdout.write(`${JSON.stringify(catalog(), null, 2)}\n`);
    return 0;
  }

  const parsed = optionsSchema.safeParse(stripUndefined(values));
  if (!parsed.success) {
    process.stderr.write(`${formatIssues(parsed.error)}\n\n${USAGE}`);
    return 2;
  }
  const options = parsed.data;

  const target = fixtureTarget(findScenario(options.scenario));
  const throttling = findThrottling(options.throttling);
  const server = await startFixtureServer();

  try {
    if (!options.json) {
      process.stderr.write(
        `Running ${options.scenario} under ${throttling.name}: ` +
          `${options.warmups} warm-up + ${options.repeats} measured runs, one at a time.\n`,
      );
    }

    const outcome = await measureScenario({
      target,
      throttling,
      origin: server.origin,
      repeats: options.repeats,
      warmups: options.warmups,
      onRun: (run, total) => {
        if (options.json) return;
        const latency = run.latencyMs === null ? 'below threshold' : `${run.latencyMs.toFixed(1)} ms`;
        process.stderr.write(`  run ${run.index}/${total}: ${latency}\n`);
      },
    });

    const report = buildReport({ target, throttling, ...outcome });
    const serialised = `${JSON.stringify(report, null, 2)}\n`;

    if (options.out) {
      const target = resolve(options.out);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, serialised, 'utf8');
      if (!options.json) process.stderr.write(`\nReport written to ${target}\n`);
    }

    process.stdout.write(options.json ? serialised : `\n${formatReport(report)}\n`);
    return 0;
  } finally {
    await server.close();
  }
}

function catalog() {
  return {
    scenarios: SCENARIOS.map(({ name, title, expectation }) => ({ name, title, expectation })),
    throttling: THROTTLING_PROFILES.map(({ name, description }) => ({ name, description })),
  };
}

function listing(): string {
  const scenarios = SCENARIOS.map(
    (scenario) => `  ${scenario.name.padEnd(12)} ${scenario.title}\n${' '.repeat(16)}${scenario.expectation}`,
  ).join('\n');
  const profiles = THROTTLING_PROFILES.map(
    (profile) => `  ${profile.name.padEnd(16)} ${profile.description}`,
  ).join('\n');
  return `Scenarios:\n${scenarios}\n\nThrottling profiles:\n${profiles}\n`;
}

function stripUndefined(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `error: ${issue.path.join('.') || '(options)'}: ${issue.message}`)
    .join('\n');
}

/** Only run when invoked directly, so tests can import `main` without side effects. */
function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
