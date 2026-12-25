import {
  afterNextRender,
  computed,
  effect,
  inject,
  Injectable,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { type Observable, tap } from 'rxjs';
import { ApiClient } from '../api/api.client';
import { isTerminal, type Run, type RunRow } from '../api/api.types';
import { RunStream } from '../api/run-stream';

const STORAGE_KEY = 'inp-lab.my-test';

/**
 * The run last opened, the visitor's own test and the recent list, kept in step.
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

  /** Remembered through a refresh, like the answers it came from. */
  private readonly mineId = signal<string | undefined>(undefined);

  /**
   * The test this tab started, until its results have been seen. Apart from `run`, because
   * looking at someone else's run must not lose the way back to one's own.
   */
  readonly mine = linkedSignal<string | undefined, Run | undefined>({
    source: this.mineId,
    computation: () => undefined,
  });
  private readonly mineIsDone = computed(() => isTerminal(this.mine()?.status ?? 'QUEUED'));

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

    // The stream above already covers one's own test while it is the one open.
    effect((onCleanup) => {
      const id = this.mineId();
      if (!id || this.mineIsDone() || id === this.openId()) return;

      const close = this.stream.connect(
        id,
        (snapshot) => this.apply(snapshot),
        () => this.api.getRun(id).subscribe({ next: (run) => this.apply(run), error: () => {} }),
      );
      onCleanup(close);
    });

    // Opened after it had finished, it arrives here without any stream.
    effect(() => {
      const run = this.run.hasValue() ? this.run.value() : undefined;
      if (run && run.id === this.mineId()) untracked(() => this.mine.set(run));
    });

    afterNextRender(() => {
      try {
        this.mineId.set(sessionStorage.getItem(STORAGE_KEY) ?? undefined);
      } catch {
        // Storage can be blocked; only a refresh loses the way back then.
      }
    });
  }

  /** Remembers a test just started as the visitor's own. */
  follow(run: Run): void {
    this.mineId.set(run.id);
    this.mine.set(run);
    try {
      sessionStorage.setItem(STORAGE_KEY, run.id);
    } catch {
      // As above.
    }
  }

  forgetMine(): void {
    this.mineId.set(undefined);
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // As above.
    }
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

  /** Stops a run of one's own; the worker then takes the next one waiting. */
  stop(id: string): Observable<Run> {
    return this.api.stopRun(id).pipe(tap((run) => this.apply(run)));
  }

  private apply(run: Run): void {
    if (run.id === this.openId()) {
      // Live updates do not say whose run it is, so that is carried over.
      const mine = run.mine ?? (this.run.hasValue() ? this.run.value().mine : undefined);
      this.run.set({ ...run, mine });
    }
    if (run.id === this.mineId()) this.mine.set(run);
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
