import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiClient } from '../../api/api.client';

@Component({
  selector: 'app-submit-page',
  imports: [FormsModule],
  templateUrl: './submit-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubmitPage {
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);

  protected readonly catalog = this.api.catalogResource();

  protected readonly scenario = signal('');
  protected readonly throttling = signal('');
  protected readonly repeats = signal(5);

  protected readonly submitting = signal(false);
  protected readonly submitError = signal<string | null>(null);

  /** The chosen scenario, falling back to the first one the API offers. */
  protected chosenScenario(): string {
    return this.scenario() || this.catalog.value()?.scenarios[0]?.name || '';
  }

  protected chosenThrottling(): string {
    return this.throttling() || this.catalog.value()?.defaultThrottling || '';
  }

  protected expectationFor(name: string): string | undefined {
    return this.catalog.value()?.scenarios.find((option) => option.name === name)?.expectation;
  }

  protected submit(): void {
    const scenario = this.chosenScenario();
    if (!scenario || this.submitting()) {
      return;
    }

    this.submitting.set(true);
    this.submitError.set(null);

    this.api
      .createRun({ scenario, throttling: this.chosenThrottling(), repeats: this.repeats() })
      .subscribe({
        next: (run) => {
          void this.router.navigate(['/runs', run.id]);
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.submitError.set(describeHttpError(error));
        },
      });
  }
}

function describeHttpError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'error' in error) {
    const body = (error as { error?: { message?: string } }).error;
    if (body?.message) {
      return body.message;
    }
  }
  return 'The run could not be queued. Is the API running?';
}
