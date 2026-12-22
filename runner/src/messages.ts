import { z } from 'zod';

/**
 * The contract with the API. Shape is validated strictly, but scenario and throttling are
 * plain strings on purpose: an unknown name should come back to the caller as a failed run
 * with a reason, not vanish into the dead-letter queue.
 */
export const runJobSchema = z.object({
  runId: z.uuid(),
  scenario: z.string().min(1),
  throttling: z.string().min(1),
  repeats: z.number().int().min(1).max(25),
});

export type RunJob = z.infer<typeof runJobSchema>;

/** Status changes the worker publishes, all on one queue so they stay ordered. */
export interface RunStarted {
  runId: string;
  status: 'started';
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

export type RunEvent = RunStarted | RunCompleted | RunFailed;

/** Keeps worker failures readable in the API without leaking a whole stack trace. */
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const firstLine = error.message.split('\n')[0] ?? error.message;
    return firstLine.slice(0, 500);
  }
  return String(error).slice(0, 500);
}
