import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { runName } from '../../api/page-name';
import { throttlingLabel } from '../../api/throttling-labels';
import { verdictOf } from '../../api/verdict';
import { StatusBadge } from '../../report/status-badge';
import { RunsStore } from '../../state/runs.store';

@Component({
  selector: 'app-runs-page',
  imports: [RouterLink, DatePipe, DecimalPipe, StatusBadge],
  templateUrl: './runs-page.html',
  styleUrl: './runs-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RunsPage {
  private readonly store = inject(RunsStore);
  protected readonly runs = this.store.recent;
  protected readonly throttlingLabel = throttlingLabel;
  protected readonly runName = runName;
  protected readonly verdictOf = verdictOf;
  /** Said to screen readers, which cannot see the colour of the ring. */
  protected readonly VERDICT_WORDS = { quick: 'quick', fair: 'could be better', slow: 'slow' };

  constructor() {
    this.store.openRecent();
  }
}
