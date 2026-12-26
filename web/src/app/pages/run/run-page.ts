import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { isTerminal } from '../../api/api.types';
import { breakable, runName } from '../../api/page-name';
import { throttlingLabel } from '../../api/throttling-labels';
import { MeasuringNow } from '../../report/measuring-now';
import { ReportView } from '../../report/report-view';
import { StatusBadge } from '../../report/status-badge';
import { RunsStore } from '../../state/runs.store';

@Component({
  selector: 'app-run-page',
  imports: [RouterLink, ReportView, StatusBadge, MeasuringNow],
  templateUrl: './run-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RunPage {
  /** Bound from the route parameter by withComponentInputBinding. */
  readonly id = input<string>();

  private readonly store = inject(RunsStore);

  protected readonly run = this.store.run;
  protected readonly runName = runName;
  protected readonly breakable = breakable;
  protected readonly throttlingLabel = throttlingLabel;

  protected readonly waiting = computed(
    () => this.run.hasValue() && !isTerminal(this.run.value().status),
  );

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => this.store.open(id));
    });
  }
}
