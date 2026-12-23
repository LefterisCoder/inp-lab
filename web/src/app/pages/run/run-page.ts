import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiClient } from '../../api/api.client';
import { isTerminal } from '../../api/api.types';
import { RunStream } from '../../api/run-stream';
import { MeasuringNow } from '../../report/measuring-now';
import { ReportView } from '../../report/report-view';
import { StatusBadge } from '../../report/status-badge';

@Component({
  selector: 'app-run-page',
  imports: [RouterLink, ReportView, StatusBadge, MeasuringNow],
  templateUrl: './run-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RunPage {
  /** Bound from the route parameter by withComponentInputBinding. */
  readonly id = input<string>();

  private readonly api = inject(ApiClient);
  private readonly stream = inject(RunStream);

  protected readonly run = this.api.runResource(this.id);

  /**
   * The effect below watches the status rather than the whole run, so a repeated snapshot
   * at the same status does not tear the stream down and open a new one.
   */
  private readonly status = computed(() => this.run.value()?.status);

  protected readonly waiting = computed(() => {
    const status = this.status();
    return status === 'QUEUED' || status === 'RUNNING';
  });

  constructor() {
    effect((onCleanup) => {
      const runId = this.id();
      const status = this.status();
      if (!runId || !status || isTerminal(status)) {
        return;
      }

      const close = this.stream.connect(
        runId,
        (snapshot) => this.run.set(snapshot),
        // The socket dropped: re-read the run so a transition missed while it was down
        // cannot strand this page on a stale status.
        () => this.run.reload(),
      );
      onCleanup(close);
    });
  }
}
