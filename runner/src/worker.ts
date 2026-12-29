import {
  connect,
  type Channel,
  type ChannelModel,
  type ConsumeMessage,
} from 'amqplib';
import { realpathSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describeError, encodeEvent, runJobSchema, stopRunSchema, type RunEvent, type RunJob } from './messages.ts';
import { egressPolicy } from './egress-policy.ts';
import { measureScenario } from './measure.ts';
import { buildReport } from './report.ts';
import { findScenario } from './scenarios.ts';
import { fixtureTarget, urlTarget, type Target } from './targets.ts';
import { startFixtureServer, type FixtureServer } from './server.ts';
import { findThrottling } from './throttling.ts';
import { checkUrl } from './url-guard.ts';

const config = {
  url: process.env['RABBITMQ_URL'] ?? 'amqp://inplab:inplab-local-dev@localhost:5672',
  exchange: process.env['INPLAB_EXCHANGE'] ?? 'inp-lab',
  runsQueue: process.env['INPLAB_RUNS_QUEUE'] ?? 'inp-lab.runs',
  runEventsQueue: process.env['INPLAB_RUN_EVENTS_QUEUE'] ?? 'inp-lab.run-events',
  runsRoutingKey: process.env['INPLAB_RUNS_ROUTING_KEY'] ?? 'run.requested',
  startedRoutingKey: process.env['INPLAB_STARTED_ROUTING_KEY'] ?? 'run.started',
  progressRoutingKey: process.env['INPLAB_PROGRESS_ROUTING_KEY'] ?? 'run.progress',
  finishedRoutingKey: process.env['INPLAB_FINISHED_ROUTING_KEY'] ?? 'run.finished',
  deadLetterExchange: process.env['INPLAB_DLX'] ?? 'inp-lab.dlx',
  deadLetterQueue: process.env['INPLAB_DLQ'] ?? 'inp-lab.runs.dlq',
  controlExchange: process.env['INPLAB_CONTROL_EXCHANGE'] ?? 'inp-lab.control',
  warmups: Number(process.env['INPLAB_WARMUPS'] ?? '1'),
};

/** Read at the start, so that a mistake in it stops the worker rather than a protection. */
const policy = egressPolicy(process.env);

/** The run being measured, and those to skip when their turn comes. */
let current: { readonly runId: string; readonly abort: AbortController } | null = null;
// shortcut: kept in memory, so a worker that restarts measures a stopped run for nothing. The
// API ignores the result; ask it before starting if that ever costs too much.
const stopped = new Set<string>();
/** As long as the API lets a run wait. Another worker may have had it, and then it never comes. */
const FORGET_STOPPED_MS = 3 * 60 * 60_000;

/** Written again and again while there is a broker to take jobs from, for the health check in compose.yaml. */
const ALIVE_FILE = '/tmp/inp-lab-worker-alive';
const ALIVE_EVERY_MS = 10_000;

function log(message: string, extra: Record<string, unknown> = {}): void {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), message, ...extra })}\n`);
}

export async function startWorker(): Promise<void> {
  const server = await startFixtureServer();
  log('fixture server listening', { origin: server.origin });

  let inFlight: Promise<void> = Promise.resolve();
  let channel!: Channel;
  let consumerTag = '';
  let ready = false;

  const sayAlive = () => {
    if (ready) writeFileSync(ALIVE_FILE, '');
  };
  rmSync(ALIVE_FILE, { force: true });
  setInterval(sayAlive, ALIVE_EVERY_MS).unref();

  /** Runs on every connection, the first included: a new one starts with no channel at all. */
  const setup = async (connection: ChannelModel): Promise<void> => {
    channel = await assertTopology(connection);
    // One measurement at a time per worker: anything more would share the throttled CPU
    // budget between pages and make every number meaningless.
    await channel.prefetch(1);
    await listenForStops(channel);

    const jobs = channel;
    const consumer = await jobs.consume(config.runsQueue, (message) => {
      if (message === null) return;
      inFlight = inFlight
        .then(() => handleMessage(jobs, server, message))
        // Only a lost connection gets here, and then the broker hands the job out again.
        .catch((error: unknown) => log('lost a job midway', { error: describeError(error) }));
    });
    consumerTag = consumer.consumerTag;
    ready = true;
    sayAlive();
    log('waiting for jobs', { queue: config.runsQueue, consumerTag });

    // The broker can close a channel and keep the connection, which recovery does not notice.
    jobs.once('error', () => {
      setup(connection).catch((error: unknown) => {
        log('could not open a new channel', { error: describeError(error) });
        process.exit(1);
      });
    });
  };

  // Recovery handles a broker that is slower to start than this worker, or restarts under it.
  const connection = await connect(config.url, {
    recovery: { initialDelay: 500, maxDelay: 10_000, factor: 2, setup },
  });
  connection.on('error', (error: unknown) => log('connection error', { error: describeError(error) }));
  // The job goes back to the queue with the connection, so finishing it here would be wasted.
  connection.on('disconnect', () => {
    log('lost the broker');
    ready = false;
    rmSync(ALIVE_FILE, { force: true });
    current?.abort.abort();
  });
  log('connected to the broker');

  await new Promise<void>((resolveShutdown) => {
    const shutdown = (signal: string) => {
      log('shutting down', { signal });
      void (async () => {
        try {
          await channel.cancel(consumerTag);
          await inFlight;
          await channel.close();
          await connection.close();
        } catch (error) {
          log('error while shutting down', { error: describeError(error) });
        }
        await server.close();
        resolveShutdown();
      })();
    };
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT', () => shutdown('SIGINT'));
  });
}

/**
 * Declares the same topology the API declares in RabbitConfig.java. Both sides asserting
 * it is ordinary AMQP practice and means neither has to start first; if the definitions
 * ever disagree, RabbitMQ rejects the second one loudly with PRECONDITION_FAILED rather
 * than failing quietly. The compose smoke test exercises both orders.
 */
async function assertTopology(connection: ChannelModel): Promise<Channel> {
  const channel = await connection.createChannel();
  // amqplib surfaces channel faults as an 'error' event; without a listener Node exits.
  channel.on('error', (error: unknown) => log('channel error', { error: describeError(error) }));

  await channel.assertExchange(config.exchange, 'topic', { durable: true, autoDelete: false });
  await channel.assertExchange(config.deadLetterExchange, 'fanout', { durable: true, autoDelete: false });
  await channel.assertExchange(config.controlExchange, 'fanout', { durable: true, autoDelete: false });

  await channel.assertQueue(config.runsQueue, {
    durable: true,
    arguments: { 'x-dead-letter-exchange': config.deadLetterExchange },
  });
  await channel.assertQueue(config.runEventsQueue, { durable: true });
  await channel.assertQueue(config.deadLetterQueue, { durable: true });

  await channel.bindQueue(config.runsQueue, config.exchange, config.runsRoutingKey);
  await channel.bindQueue(config.runEventsQueue, config.exchange, config.startedRoutingKey);
  await channel.bindQueue(config.runEventsQueue, config.exchange, config.progressRoutingKey);
  await channel.bindQueue(config.runEventsQueue, config.exchange, config.finishedRoutingKey);
  await channel.bindQueue(config.deadLetterQueue, config.deadLetterExchange, '');

  return channel;
}

/** Every worker hears about every stop, since only one of them has the run, or none yet. */
async function listenForStops(channel: Channel): Promise<void> {
  const { queue } = await channel.assertQueue('', { exclusive: true, autoDelete: true });
  await channel.bindQueue(queue, config.controlExchange, '');
  await channel.consume(
    queue,
    (message) => {
      if (message === null) return;
      const parsed = stopRunSchema.safeParse(jsonOf(message));
      if (!parsed.success) {
        log('ignored a malformed stop');
      } else if (current?.runId === parsed.data.runId) {
        current.abort.abort();
      } else {
        const { runId } = parsed.data;
        stopped.add(runId);
        setTimeout(() => stopped.delete(runId), FORGET_STOPPED_MS).unref();
      }
    },
    { noAck: true },
  );
}

function jsonOf(message: ConsumeMessage): unknown {
  try {
    return JSON.parse(message.content.toString('utf8'));
  } catch {
    return null;
  }
}

async function handleMessage(
  channel: Channel,
  server: FixtureServer,
  message: ConsumeMessage,
): Promise<void> {
  const parsed = parseJob(message);
  if (!parsed.ok) {
    // Malformed beyond repair: redelivering it would fail identically, so dead-letter it.
    log('rejected a malformed job', { error: parsed.error });
    channel.nack(message, false, false);
    return;
  }

  const job = parsed.job;
  if (stopped.delete(job.runId)) {
    log('skipped a stopped run', { runId: job.runId });
    channel.ack(message);
    return;
  }

  if (message.fields.redelivered) {
    retryOnce(channel, message, job.runId);
    return;
  }

  const abort = new AbortController();
  current = { runId: job.runId, abort };
  // Told before the browser launches, so the UI can show "running" during the slow part.
  publish(channel, config.startedRoutingKey, { runId: job.runId, status: 'started' });

  try {
    publish(channel, config.finishedRoutingKey, await runJob(job, server, channel, abort.signal));
  } catch (error) {
    if (abort.signal.aborted) {
      // The API marked it stopped before telling us, so there is nothing to report.
      log('run stopped', { runId: job.runId });
    } else {
      log('run failed', { runId: job.runId, error: describeError(error) });
      publish(channel, config.finishedRoutingKey, {
        runId: job.runId,
        status: 'failed',
        error: describeError(error),
      });
    }
  } finally {
    current = null;
  }
  channel.ack(message);
}

/**
 * The worker that had this job is gone. That is usually a restart, but it may be the page that
 * brought it down, and then it would bring down every worker it is handed to. So the job goes
 * back once, marked, and the next time it is given up on.
 */
function retryOnce(channel: Channel, message: ConsumeMessage, runId: string): void {
  if (message.properties.headers?.['retried']) {
    log('gave up on a run that keeps losing its worker', { runId });
    publish(channel, config.finishedRoutingKey, {
      runId,
      status: 'failed',
      error: 'The test was interrupted twice, so we gave up on it.',
    });
  } else {
    channel.sendToQueue(config.runsQueue, message.content, {
      contentType: 'application/json',
      persistent: true,
      headers: { retried: true },
    });
  }
  channel.ack(message);
}

function parseJob(message: ConsumeMessage): { ok: true; job: RunJob } | { ok: false; error: string } {
  try {
    const parsed = runJobSchema.safeParse(JSON.parse(message.content.toString('utf8')));
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    }
    return { ok: true, job: parsed.data };
  } catch (error) {
    return { ok: false, error: describeError(error) };
  }
}

async function runJob(
  job: RunJob,
  server: FixtureServer,
  channel: Channel,
  signal: AbortSignal,
): Promise<RunEvent> {
  const throttling = findThrottling(job.throttling);
  const target = await resolveTarget(job);

  log('starting run', {
    runId: job.runId,
    target: job.scenario ?? job.url,
    throttling: throttling.name,
  });
  const startedAt = Date.now();

  const outcome = await measureScenario({
    target,
    throttling,
    origin: server.origin,
    repeats: job.repeats,
    warmups: config.warmups,
    signal,
    policy,
    onProgress: ({ phase, completed, total, warmups, note, routes }) => {
      publish(channel, config.progressRoutingKey, {
        runId: job.runId,
        status: 'progress',
        phase,
        completed,
        total,
        warmups,
        note,
        routes,
      });
    },
  });

  const report = buildReport({ target, throttling, ...outcome });
  log('finished run', {
    runId: job.runId,
    tookMs: Date.now() - startedAt,
    medianLatencyMs: report.summary.latencyMs?.median ?? null,
  });

  return { runId: job.runId, status: 'completed', report };
}

/**
 * The URL is checked again here even though the API already checked it. The worker is
 * what actually opens the browser, so it is the last place the address can be verified,
 * and it is the address validated here that gets pinned into Chromium's resolver.
 */
async function resolveTarget(job: RunJob): Promise<Target> {
  if (job.scenario) {
    // An unknown name means the API's allow-list has drifted from the runner's. Failing
    // the run reports that immediately instead of letting it time out.
    return fixtureTarget(findScenario(job.scenario));
  }

  const checked = await checkUrl(job.url as string, { policy });
  if (!checked.ok) {
    throw new Error(checked.reason);
  }
  // No selector means the run scans the page and measures the slowest element itself.
  return urlTarget(checked, job.selector ?? null);
}

function publish(channel: Channel, routingKey: string, event: RunEvent): void {
  channel.publish(
    config.exchange,
    routingKey,
    encodeEvent(event),
    { contentType: 'application/json', persistent: true },
  );
}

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
  startWorker().catch((error: unknown) => {
    log('worker stopped', { error: describeError(error) });
    process.exitCode = 1;
  });
}
