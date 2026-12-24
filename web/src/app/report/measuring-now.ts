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
import { InpFacts } from './inp-facts.component';

interface Step {
  readonly name: string;
  readonly note: string;
  readonly done: boolean;
  readonly active: boolean;
  readonly showRepeats: boolean;
}

interface Tick {
  readonly index: number;
  readonly done: boolean;
  readonly active: boolean;
}

const OPEN: readonly [string, string] = ['Open Chromium', 'Under throttling, with its own sandbox on'];
const SCAN: readonly [string, string] = [
  'Scan the page',
  'Tap each interactive element once to find the slowest',
];
const REST: ReadonlyArray<readonly [string, string]> = [
  ['Warm-up run', 'Discarded, so it never reaches the report'],
  ['Replay the interaction', 'A fresh browser context each time, one at a time'],
  ['Build the report', 'The median, the scripts responsible and anything that moved'],
];

/**
 * The screen shown while a run is queued or measuring, as a checklist of what the worker
 * is doing.
 *
 * Which step is active comes from real progress events, never from a timer. Until the
 * first one arrives — the opening seconds of a run, or a page loaded mid-run, since
 * progress is live-only — the checklist stays on the first step rather than claiming
 * repeats are finished. It under-reports instead of inventing, and corrects itself on the
 * next event.
 */
@Component({
  selector: 'app-measuring-now',
  imports: [InpFacts],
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

  /** A URL run with no selector works out for itself what is worth tapping. */
  protected readonly scanning = computed(
    () => this.run().url !== null && this.run().selector === null,
  );

  private readonly stepNames = computed(() =>
    this.scanning() ? [OPEN, SCAN, ...REST] : [OPEN, ...REST],
  );

  /** Index of the step that carries the per-repeat ticks. */
  private readonly replayStep = computed(() => (this.scanning() ? 3 : 2));

  protected readonly hasProgress = computed(() => this.run().progress !== null);

  /** How many measured repeats have finished; warm-ups do not count. */
  private readonly finishedRepeats = computed(() => {
    const progress = this.run().progress;
    if (progress === null || progress.phase === 'scanning') return 0;
    return Math.max(0, Math.min(progress.completed - progress.warmups, this.repeatCount()));
  });

  private readonly repeatCount = computed(() => {
    const progress = this.run().progress;
    return progress === null || progress.phase === 'scanning'
      ? this.run().repeats
      : Math.max(0, progress.total - progress.warmups);
  });

  /** Which checklist step the worker is on, or -1 while the run is still queued. */
  private readonly activeStep = computed(() => {
    const run = this.run();
    if (run.status === 'QUEUED') return -1;

    const progress = run.progress;
    if (progress === null) return 0;
    // While scanning, the run has not reached the warm-up yet.
    if (progress.phase === 'scanning') return this.scanning() ? 1 : 0;

    const replay = this.replayStep();
    if (progress.completed < progress.warmups) return replay - 1;
    if (progress.completed < progress.total) return replay;
    return replay + 1;
  });

  protected readonly steps = computed<Step[]>(() => {
    const active = this.activeStep();
    const replay = this.replayStep();
    return this.stepNames().map(([name, note], index) => ({
      name,
      note,
      done: index < active,
      active: index === active,
      showRepeats: index === replay,
    }));
  });

  protected readonly ticks = computed<Tick[]>(() => {
    const finished = this.finishedRepeats();
    const onReplay = this.activeStep() === this.replayStep();
    return Array.from({ length: this.repeatCount() }, (_unused, index) => ({
      index,
      done: index < finished,
      active: onReplay && index === finished,
    }));
  });

  protected readonly countLabel = computed(() => {
    const total = this.repeatCount();
    const active = this.activeStep();
    const replay = this.replayStep();

    if (active > replay) return `${total} of ${total} done`;
    if (active < replay) {
      // Nothing has been measured yet, and with no progress yet nothing is claimed.
      return this.hasProgress() || this.queued()
        ? `${total} to go`
        : 'progress appears at the first repeat';
    }
    return `Repeat ${this.finishedRepeats() + 1} of ${total}`;
  });

  /** Announced to screen readers, which cannot see the spinner moving down the list. */
  protected readonly statusLine = computed(() => {
    const active = this.activeStep();
    if (active < 0) return 'Waiting for a worker';

    const progress = this.run().progress;
    if (progress?.phase === 'scanning' && this.scanning()) {
      return `Scanning the page: ${progress.completed} of ${progress.total} elements`;
    }
    return active === this.replayStep()
      ? this.countLabel()
      : (this.stepNames()[active]?.[0] ?? 'Measuring');
  });

  protected readonly elapsed = computed(() => {
    const run = this.run();
    const since = Date.parse(run.startedAt ?? run.createdAt);
    if (Number.isNaN(since)) return null;

    const seconds = Math.max(0, Math.floor((this.now() - since) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });
}
