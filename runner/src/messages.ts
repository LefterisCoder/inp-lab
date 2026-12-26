import { z } from 'zod';

/**
 * The contract with the API. Shape is validated strictly, but scenario and throttling are
 * plain strings on purpose: an unknown name should come back to the caller as a failed run
 * with a reason, not vanish into the dead-letter queue.
 */
export const runJobSchema = z
  .object({
    runId: z.uuid(),
    scenario: z.string().min(1).nullish(),
    url: z.string().min(1).nullish(),
    selector: z.string().min(1).nullish(),
    throttling: z.string().min(1),
    repeats: z.number().int().min(1).max(25),
  })
  .refine((job) => Boolean(job.scenario) !== Boolean(job.url), {
    message: 'a job must name either a scenario or a url, not both',
  });

export const stopRunSchema = z.object({ runId: z.uuid() });

export type RunJob = z.infer<typeof runJobSchema>;

/** Status changes the worker publishes, all on one queue so they stay ordered. */
export interface RunStarted {
  runId: string;
  status: 'started';
}

/** Sent as each pass begins, so the UI can show real progress rather than a guess. */
export interface RunProgress {
  runId: string;
  status: 'progress';
  /** "scanning" while probing candidates, "measuring" during the real repeats. */
  phase: 'scanning' | 'measuring';
  completed: number;
  /** Zero until a scan has searched the page. */
  total: number;
  warmups: number;
  /** What is happening right now, in words for whoever is waiting. */
  note: string;
  /** Routes of a single-page app the scan has come across and will search too. */
  routes?: readonly string[] | undefined;
}

export interface RunCompleted {
  runId: string;
  status: 'completed';
  report: unknown;
}

export interface RunFailed {
  runId: string;
  status: 'failed';
  error: string;
}

export type RunEvent = RunStarted | RunProgress | RunCompleted | RunFailed;

/** Keeps worker failures readable in the API without leaking a whole stack trace. */
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const firstLine = error.message.split('\n')[0] ?? error.message;
    return firstLine.slice(0, 500);
  }
  return String(error).slice(0, 500);
}

/** Longer than any address the API accepts; a page has no honest use for more. */
const MAX_TEXT = 4_000;
const MAX_LIST = 200;
/** The broker closes the channel over a message of 16 MB. */
const MAX_BYTES = 8_000_000;

/**
 * An event as it goes on the wire. Names, addresses and even the timings come from a page that
 * may be hostile, so their size is capped here, and so is what the database cannot store.
 */
export function encodeEvent(event: RunEvent): Buffer {
  const json = JSON.stringify(event, (_key, value: unknown) => {
    if (Array.isArray(value)) return value.slice(0, MAX_LIST);
    if (typeof value !== 'string') return value;
    const text = value.replaceAll('\0', '');
    return text.startsWith('data:image/') ? text : text.slice(0, MAX_TEXT);
  });
  const bytes = Buffer.from(json, 'utf8');
  if (bytes.length <= MAX_BYTES) return bytes;
  return encodeEvent({ runId: event.runId, status: 'failed', error: 'The result was too large to keep.' });
}
