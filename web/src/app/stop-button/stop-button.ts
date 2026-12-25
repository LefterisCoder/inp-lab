import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { RunsStore } from '../state/runs.store';

/** Stops a run of one's own. Whoever shows it checks that it is, and that it is not over. */
@Component({
  selector: 'app-stop-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="btn" [attr.aria-label]="'Stop testing ' + name()"
            [disabled]="stopping()" (click)="stop()">
      {{ stopping() ? 'Stopping…' : 'Stop' }}
    </button>
    <span role="alert">{{ problem() }}</span>
  `,
  styles: `
    .btn {
      min-height: 44px;
      padding: 0 20px;
      font-size: var(--text-m);
    }
    span:not(:empty) {
      display: block;
      margin-top: 4px;
      color: var(--bad);
      font-size: var(--text-s);
      white-space: normal;
    }
  `,
})
export class StopButton {
  private readonly store = inject(RunsStore);

  readonly runId = input.required<string>();
  /** What is being tested, for those who hear the button without seeing its row. */
  readonly name = input.required<string>();

  protected readonly stopping = signal(false);
  protected readonly problem = signal('');

  protected stop(): void {
    this.stopping.set(true);
    this.problem.set('');
    this.store.stop(this.runId()).subscribe({
      error: () => {
        this.stopping.set(false);
        this.problem.set('That did not work. Try again.');
      },
    });
  }
}
