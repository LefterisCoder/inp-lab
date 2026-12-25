import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiClient } from '../../api/api.client';
import { throttlingLabel } from '../../api/throttling-labels';
import { StatusBadge } from '../../report/status-badge';

@Component({
  selector: 'app-runs-page',
  imports: [RouterLink, DatePipe, StatusBadge],
  templateUrl: './runs-page.html',
  styleUrl: './runs-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RunsPage {
  private readonly api = inject(ApiClient);
  protected readonly runs = this.api.recentRunsResource(20);
  protected readonly throttlingLabel = throttlingLabel;
}
