import { DatePipe, DecimalPipe } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { isTerminal } from '../../api/api.types';
import { breakable, runName } from '../../api/page-name';
import { throttlingLabel } from '../../api/throttling-labels';
import { verdictOf } from '../../api/verdict';
import { StatusBadge } from '../../report/status-badge';
import { StopButton } from '../../stop-button/stop-button';
import { RunsStore } from '../../state/runs.store';

/** Often enough to see the next test start soon after the one before it. */
const REFRESH_MS = 4_000;

@Component({
  selector: 'app-runs-page',
  imports: [RouterLink, DatePipe, DecimalPipe, StatusBadge, StopButton],
  templateUrl: './runs-page.html',
  styleUrl: './runs-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RunsPage {
  private readonly store = inject(RunsStore);
  protected readonly runs = this.store.recent;
  protected readonly throttlingLabel = throttlingLabel;
  protected readonly runName = runName;
  protected readonly breakable = breakable;
  protected readonly isTerminal = isTerminal;
  protected readonly verdictOf = verdictOf;
  /** Said to screen readers, which cannot see the colour of the ring. */
  protected readonly VERDICT_WORDS = { quick: 'quick', fair: 'could be better', slow: 'slow' };

  constructor() {
    this.store.openRecent();

    // Only a test of one's own is followed live. The others are asked about now and then, for
    // as long as there is anything left to change.
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      const timer = setInterval(() => {
        const rows = this.runs.hasValue() ? this.runs.value() : [];
        if (rows.some((row) => !isTerminal(row.status))) this.runs.reload();
      }, REFRESH_MS);
      destroyed.onDestroy(() => clearInterval(timer));
    });
  }
}
