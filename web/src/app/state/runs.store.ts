import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { ApiClient } from '../api/api.client';
import { isTerminal, type Run, type RunRow } from '../api/api.types';
import { RunStream } from '../api/run-stream';

/**
 * The run last opened and the recent list, kept in step with each other.
 *
 * The live stream belongs here rather than to a page: a run that is still measuring keeps
 * its place when its page is left, and its row in the list moves along with it.
 */
@Injectable({ providedIn: 'root' })
export class RunsStore {
  private readonly api = inject(ApiClient);
  private readonly stream = inject(RunStream);

  private readonly openId = signal<string | undefined>(undefined);
  private readonly listWanted = signal(false);

  readonly run = this.api.runResource(this.openId);
  readonly recent = this.api.recentRunsResource(this.listWanted);

  /** Watched instead of the whole run, so a repeated snapshot does not reopen the stream. */
  private readonly status = computed(() =>
    this.run.hasValue() ? this.run.value().status : undefined,
  );

  constructor() {
    effect((onCleanup) => {
      const id = this.openId();
      const status = this.status();
      if (!id || !status || isTerminal(status)) return;

      const close = this.stream.connect(
        id,
        (snapshot) => this.apply(snapshot),
        // The socket dropped: re-read the run so a transition missed while it was down
        // cannot strand the app on a stale status.
        () => this.run.reload(),
      );
      onCleanup(close);
    });
  }

  open(id: string | undefined): void {
    if (id === this.openId()) {
      if (this.run.error()) this.run.reload();
      return;
    }
    this.openId.set(id);
  }

  /** Shows the list at once if it was loaded before, and refreshes it either way. */
  openRecent(): void {
    if (this.listWanted()) this.recent.reload();
    else this.listWanted.set(true);
  }

  private apply(run: Run): void {
    this.run.set(run);
    if (this.recent.hasValue()) {
      this.recent.update((rows) => rows?.map((row) => (row.id === run.id ? updated(row, run) : row)));
    }
  }
}

function updated(row: RunRow, run: Run): RunRow {
  return {
    ...row,
    status: run.status,
    medianLatencyMs: run.report?.summary.latencyMs?.median ?? null,
    finishedAt: run.finishedAt,
  };
}
