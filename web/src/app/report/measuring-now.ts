import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  OnDestroy,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import type { Run } from '../api/api.types';

interface Pass {
  readonly name: string;
  readonly state: string;
  readonly done: boolean;
  readonly active: boolean;
  readonly discarded: boolean;
}

/**
 * The screen shown while a run is queued or measuring.
 *
 * The per-pass list is driven by real progress events from the worker, not a timer: when
 * the API has not sent progress yet — a fresh page load mid-run, or a run still queued —
 * it falls back to an indeterminate bar rather than inventing a position.
 */
@Component({
  selector: 'app-measuring-now',
  templateUrl: './measuring-now.html',
  styleUrl: './measuring-now.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MeasuringNow implements OnDestroy {
  readonly run = input.required<Run>();

  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly now = signal(Date.now());
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    if (this.isBrowser) {
      this.timer = setInterval(() => this.now.set(Date.now()), 1000);
    }
  }

  ngOnDestroy(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }

  protected readonly queued = computed(() => this.run().status === 'QUEUED');

  /** True once the worker has told us where it is, which is the only honest source. */
  protected readonly hasProgress = computed(() => this.run().progress !== null);

  protected readonly passes = computed<Pass[]>(() => {
    const progress = this.run().progress;
    if (progress === null) return [];

    return Array.from({ length: progress.total }, (_unused, index) => {
      const isWarmup = index < progress.warmups;
      const done = index < progress.completed;
      const active = index === progress.completed;
      return {
        name: isWarmup ? 'Warm-up' : `Repeat ${index - progress.warmups + 1}`,
        state: active ? 'Running' : !done ? 'Waiting' : isWarmup ? 'Discarded' : 'Done',
        done,
        active,
        discarded: isWarmup && done,
      };
    });
  });

  protected readonly statusLine = computed(() => {
    const run = this.run();
    if (run.status === 'QUEUED') return 'Waiting for a worker';

    const progress = run.progress;
    if (progress === null) return 'Replaying the interaction';
    if (progress.completed >= progress.total) return 'Collecting the report';

    const measured = progress.total - progress.warmups;
    return progress.completed < progress.warmups
      ? 'Warm-up run'
      : `Repeat ${progress.completed - progress.warmups + 1} of ${measured}`;
  });

  /** Counts from when the worker picked the run up, falling back to when it was queued. */
  protected readonly elapsed = computed(() => {
    const run = this.run();
    const since = Date.parse(run.startedAt ?? run.createdAt);
    if (Number.isNaN(since)) return null;

    const seconds = Math.max(0, Math.floor((this.now() - since) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });
}
