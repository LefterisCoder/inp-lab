import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { throttlingLabel } from '../../api/throttling-labels';
import { StatusBadge } from '../../report/status-badge';
import { RunsStore } from '../../state/runs.store';

@Component({
  selector: 'app-runs-page',
  imports: [RouterLink, DatePipe, StatusBadge],
  templateUrl: './runs-page.html',
  styleUrl: './runs-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RunsPage {
  private readonly store = inject(RunsStore);
  protected readonly runs = this.store.recent;
  protected readonly throttlingLabel = throttlingLabel;

  constructor() {
    this.store.openRecent();
  }
}
