import type { Run } from './api.types';

/** Where an unfinished run is, in a few words. Only what the worker has reported. */
export function stepOf({ status, progress }: Run): string {
  if (status === 'QUEUED') return 'Waiting for a turn';
  if (!progress?.total) return 'Opening the page';

  const { phase, completed, total, warmups } = progress;
  if (phase === 'scanning') return `Checking ${Math.min(completed + 1, total)} of ${total}`;
  if (completed < warmups) return 'Practice tap';
  if (completed < total) return `Tap ${completed - warmups + 1} of ${total - warmups}`;
  return 'Adding it up';
}
