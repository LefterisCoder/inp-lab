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
import { Phone } from '../phone/phone';
import { InpFacts } from './inp-facts.component';

interface Piece {
  readonly state: 'done' | 'active' | 'todo';
  readonly dash: string;
  readonly turn: string;
}

/** Degrees left open between two pieces of the ring; their round ends fill half of it. */
const GAP = 12;

/**
 * The screen shown while a run is queued or measuring: a ring with one piece per tap.
 *
 * What is filled in, and the note under it, come from real progress events, never a timer. Until the first
 * one arrives — the opening seconds of a run, or a page loaded mid-run, since progress is
 * live-only — the ring stays empty rather than claiming taps are finished.
 */
@Component({
  selector: 'app-measuring-now',
  imports: [InpFacts, Phone],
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

  /** A URL run with no selector works out for itself what is worth testing. */
  private readonly finds = computed(() => this.run().url !== null && this.run().selector === null);

  protected readonly estimate = computed(() => {
    const oldPhone = this.run().throttling.startsWith('old-phone');
    if (this.finds()) return oldPhone ? '5 to 12 minutes' : '2 to 6 minutes';
    return oldPhone || this.run().repeats > 10 ? '1 to 3 minutes' : 'a minute';
  });

  protected readonly target = computed(() => {
    const { url, scenario } = this.run();
    return url?.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '') ?? scenario;
  });

  /** One piece per element while scanning, then one per tap, practice included. */
  protected readonly pieces = computed<Piece[]>(() => {
    const { progress, repeats } = this.run();
    // The practice tap is assumed until the worker says otherwise.
    const count = progress?.total || repeats + 1;
    const step = 360 / count;
    return Array.from({ length: count }, (_unused, index) => ({
      state:
        !progress?.total || index > progress.completed
          ? 'todo'
          : index < progress.completed
            ? 'done'
            : 'active',
      dash: `${step - GAP} ${360 - step + GAP}`,
      turn: `rotate(${index * step - 90 + GAP / 2} 230 230)`,
    }));
  });

  protected readonly headline = computed(() => {
    if (this.queued()) return 'Waiting for a turn';

    const progress = this.run().progress;
    if (!progress?.total) return 'Opening the page';

    const { phase, completed, total, warmups } = progress;
    if (phase === 'scanning') return `Checking ${Math.min(completed + 1, total)} of ${total}`;
    if (completed < warmups) return 'Practice tap';
    if (completed < total) return `Tap ${completed - warmups + 1} of ${total - warmups}`;
    return 'Adding it up';
  });

  /** The step in one sentence. */
  protected readonly plan = computed(() => {
    if (this.queued()) return 'One test runs at a time. Yours starts by itself.';

    const progress = this.run().progress;
    if (progress?.total && progress.phase === 'measuring') {
      return progress.warmups > 0
        ? 'The first tap is practice and does not count. You get the middle of the rest.'
        : 'You get the middle of all the taps.';
    }
    return this.finds()
      ? 'We tap each element once, then test the slowest.'
      : 'We tap it a few times and take the middle result.';
  });

  protected readonly routes = computed(() => this.run().progress?.routes ?? []);

  /** What the worker says it is doing; it says nothing before its first event. */
  protected readonly note = computed(
    () =>
      this.run().progress?.note ??
      (this.queued() ? 'Waiting for the test before yours to finish.' : 'Starting the browser.'),
  );

  protected readonly elapsed = computed(() => {
    const run = this.run();
    const since = Date.parse(run.startedAt ?? run.createdAt);
    if (Number.isNaN(since)) return null;

    const seconds = Math.max(0, Math.floor((this.now() - since) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });
}
