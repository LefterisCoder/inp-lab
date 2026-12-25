import { DecimalPipe } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  Injector,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Report } from '../api/api.types';
import { throttlingLabel } from '../api/throttling-labels';
import { ReportDetails } from './report-details';

/** Google's INP limits: quick up to the first, slow past the second. */
const QUICK_MS = 200;
const SLOW_MS = 500;
/** Where the dial's slow arc ends; anything slower stays at its end. */
const DIAL_END_MS = 800;

/** How much of a long element name fits in the headline. */
const MAX_NAME = 40;

@Component({
  selector: 'app-report-view',
  imports: [DecimalPipe, RouterLink, ReportDetails],
  templateUrl: './report-view.html',
  styleUrl: './report-view.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReportView {
  readonly report = input.required<Report>();

  private readonly injector = inject(Injector);
  private readonly finding = viewChild<ElementRef<HTMLElement>>('finding');

  protected readonly step = signal(0);

  protected readonly summary = computed(() => this.report().summary);

  /** Null when every tap was too quick for Chromium to report. */
  protected readonly median = computed(() => this.summary().latencyMs?.median ?? null);

  protected readonly threshold = computed(
    () => Number(this.report().environment['observableThresholdMs'] ?? 16),
  );

  protected readonly throttling = computed(() => throttlingLabel(this.report().throttling.name));

  /** Turns the marker from the top of the dial to the arc the median falls in. */
  protected readonly marker = computed(() => {
    const ms = this.median() ?? 0;
    const along = (from: number, to: number) => Math.min(1, (ms - from) / (to - from));
    const degrees =
      ms <= QUICK_MS
        ? 2 + 86 * along(0, QUICK_MS)
        : ms <= SLOW_MS
          ? 92 + 131 * along(QUICK_MS, SLOW_MS)
          : 227 + 131 * along(SLOW_MS, DIAL_END_MS);
    return `rotate(${degrees} 230 230)`;
  });

  protected readonly countLabel = computed(() => {
    const { repeats, runsBelowThreshold } = this.summary();
    const counted = this.median() === null ? repeats : repeats - runsBelowThreshold;
    if (counted === 1) return 'from one tap';
    return this.median() === null ? `all ${counted} taps` : `middle of ${counted} taps`;
  });

  protected readonly headline = computed(() => {
    const ms = this.median() ?? 0;
    const verdict =
      ms <= QUICK_MS ? 'is quick' : ms <= SLOW_MS ? 'could be quicker' : 'is slow to react';
    return `${this.elementName()} ${verdict}`;
  });

  /** The element the numbers are about, when a scan chose it. */
  protected readonly measured = computed(() =>
    this.report().elements?.find((element) => element.chosen),
  );

  /** The routes the scan went into, as one phrase; empty when it found none. */
  protected readonly routesSearched = computed(() => {
    const routes = this.report().elements?.map((element) => element.route?.split('?')[0]) ?? [];
    return new Intl.ListFormat('en').format([...new Set(routes.filter((route) => !!route))] as string[]);
  });

  /** Only a scan learns what an element is called; a bare selector is no headline. */
  private readonly elementName = computed(() => {
    const report = this.report();
    if (report.target.kind === 'fixture') return 'The menu';
    const label = this.measured()?.label;
    if (!label) return 'That tap';
    return `“${label.length > MAX_NAME ? `${label.slice(0, MAX_NAME - 1).trimEnd()}…` : label}”`;
  });

  protected readonly page = computed(() => {
    const { kind, title } = this.report().target;
    return kind === 'url' ? title.replace(/^https?:\/\//i, '').replace(/\/$/, '') : 'Our sample page';
  });

  protected readonly taps = computed(() => {
    const all = this.report().runs.map((run) =>
      run.latencyMs === null ? `under ${this.threshold()}` : String(Math.round(run.latencyMs)),
    );
    return `${all.join(', ')} ms`;
  });

  /** From the tap closest to the median, so the parts add up to about the big number. */
  protected readonly phases = computed(() => {
    const median = this.median();
    if (median === null) return null;
    const distance = (ms: number | null) => (ms === null ? Infinity : Math.abs(ms - median));
    const phases = [...this.report().runs]
      .sort((a, b) => distance(a.latencyMs) - distance(b.latencyMs))
      .find((run) => run.phases !== null)?.phases;
    if (!phases) return null;
    return [
      { name: 'Waiting to start', ms: Math.max(0, phases.inputDelayMs), color: '#2a9d90' },
      { name: 'Running the page’s code', ms: Math.max(0, phases.processingMs), color: '#e8603f' },
      { name: 'Showing the change', ms: Math.max(0, phases.presentationMs), color: '#2f6fb5' },
    ];
  });

  protected readonly biggestPart = computed(() => {
    const parts = this.phases() ?? [];
    const sizes = parts.map((part) => part.ms);
    const biggest = Math.max(...sizes);
    const share = biggest / sizes.reduce((sum, ms) => sum + ms, 0);
    const amount = share >= 0.8 ? 'Almost all' : share >= 0.5 ? 'Most' : 'The biggest part';
    const what = [
      'the page being too busy to start',
      'the page’s own code running after the tap',
      'the browser getting the change onto the screen',
    ][sizes.indexOf(biggest)];
    return `${amount} of the wait is ${what}.`;
  });

  /** The rest are in the technical details. */
  protected readonly scripts = computed(() => this.summary().topScripts.slice(0, 3));

  protected readonly moved = computed(() => this.summary().shiftAfterInteraction.median > 0);

  protected readonly hiddenFromCls = computed(() => this.summary().clsOfficial.median === 0);

  protected readonly titles = computed(() => [
    'Where the time went',
    // A quick tap has code behind it too, but nothing that needs fixing.
    (this.median() ?? 0) > QUICK_MS ? 'Fix this first' : 'What ran',
    this.moved() ? 'Something moved' : 'Nothing moved',
  ]);

  protected goTo(step: number): void {
    this.step.set(step);
    // The button just pressed may be gone, so keyboard users continue from the heading.
    afterNextRender(() => this.finding()?.nativeElement.focus(), { injector: this.injector });
  }

  protected fileOf(url: string): string {
    return url.split(/[?#]/)[0]?.split('/').pop() || url || '(unknown source)';
  }
}
