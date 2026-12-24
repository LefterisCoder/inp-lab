import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Report } from '../api/api.types';

@Component({
  selector: 'app-report-view',
  imports: [DecimalPipe],
  templateUrl: './report-view.html',
  styleUrl: './report-view.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReportView {
  readonly report = input.required<Report>();

  protected readonly summary = computed(() => this.report().summary);

  /** The first measured run that produced a phase breakdown. */
  protected readonly phases = computed(
    () => this.report().runs.find((run) => run.phases !== null)?.phases ?? null,
  );

  /** Where the measured interaction took place, and where it went if it routed. */
  protected readonly measuredAt = computed(() => {
    const report = this.report();
    const page = report.target.kind === 'url' ? pathOf(report.target.title) : report.target.title;
    return { page, routedTo: report.target.routeChangedTo };
  });

  /** True when any element routed in the browser, which makes this a single-page app. */
  protected readonly hasRouteChange = computed(
    () => this.report().elements?.some((element) => element.routeChangedTo !== null) ?? false,
  );

  protected readonly threshold = computed(
    () => Number(this.report().environment['observableThresholdMs'] ?? 16),
  );

  /**
   * A tap that pushes content down scores zero official CLS, because the browser
   * attributes the shift to recent input. Saying so is the whole point of showing both.
   */
  protected readonly shiftExcluded = computed(
    () => this.summary().clsOfficial.median === 0 && this.summary().shiftAfterInteraction.median > 0,
  );

  protected shortSource(url: string): string {
    if (!url) {
      return '(unknown source)';
    }
    try {
      return new URL(url).pathname;
    } catch {
      return url;
    }
  }

  protected networkLabel(): string {
    const network = this.report().throttling.network;
    return network
      ? `${network.downloadKbps} kbps down, ${network.latencyMs} ms RTT`
      : 'no network shaping';
  }
}

/** A route reads better as a path than as a whole address. */
function pathOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || '/';
  } catch {
    return url;
  }
}
