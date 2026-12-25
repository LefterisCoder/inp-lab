import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { RunStatus } from '../api/api.types';

@Component({
  selector: 'app-status-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="badge" [class]="tone()">{{ label() }}</span>`,
  styles: `
    .badge {
      font-size: var(--text-m);
      font-weight: 600;
      white-space: nowrap;
    }
    .queued,
    .stopped { color: var(--ink-muted); }
    .running { color: var(--warn); }
    .completed { color: var(--good); }
    .failed { color: var(--bad); }
  `,
})
export class StatusBadge {
  readonly status = input.required<RunStatus>();

  protected readonly tone = computed(() => this.status().toLowerCase());

  protected readonly label = computed(() => {
    switch (this.status()) {
      case 'QUEUED':
        return 'Queued';
      case 'RUNNING':
        return 'Running';
      case 'COMPLETED':
        return 'Completed';
      case 'FAILED':
        return 'Failed';
      case 'STOPPED':
        return 'Stopped';
    }
  });
}
