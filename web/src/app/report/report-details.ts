import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Report } from '../api/api.types';

/** Everything a report holds, for whoever has to fix what it found. */
@Component({
  selector: 'app-report-details',
  imports: [DecimalPipe, RouterLink],
  templateUrl: './report-details.html',
  styleUrl: './report-details.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReportDetails {
  readonly report = input.required<Report>();

  protected readonly summary = computed(() => this.report().summary);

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
