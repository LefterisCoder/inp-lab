import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { RunStatus } from '../api/api.types';

@Component({
  selector: 'app-status-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="badge" [class]="tone()">{{ label() }}</span>`,
  styles: `
    .badge {
      display: inline-block;
      padding: 0.15rem 0.55rem;
      border-radius: 999px;
      font-size: 0.8rem;
      font-weight: 600;
      border: 1px solid currentColor;
      white-space: nowrap;
    }
    .queued { color: var(--ink-muted); }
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
    }
  });
}
