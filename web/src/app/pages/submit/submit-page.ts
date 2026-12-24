import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiClient } from '../../api/api.client';
import type { CreateRun } from '../../api/api.types';

type Mode = 'scenario' | 'url';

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

  protected readonly mode = signal<Mode>('scenario');
  protected readonly scenario = signal('');
  protected readonly url = signal('');
  protected readonly selector = signal('');
  protected readonly throttling = signal('');
  protected readonly repeats = signal(5);

  protected readonly submitting = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected chosenScenario(): string {
    return this.scenario() || this.catalog.value()?.scenarios[0]?.name || '';
  }

  protected chosenThrottling(): string {
    return this.throttling() || this.catalog.value()?.defaultThrottling || '';
  }

  protected expectationFor(name: string): string | undefined {
    return this.catalog.value()?.scenarios.find((option) => option.name === name)?.expectation;
  }

  protected readonly canSubmit = computed(() => {
    if (this.submitting()) return false;
    return this.mode() === 'scenario' ? this.chosenScenario() !== '' : this.url().trim() !== '';
  });

  protected setMode(mode: Mode): void {
    this.mode.set(mode);
    this.submitError.set(null);
  }

  protected submit(): void {
    if (!this.canSubmit()) return;

    this.submitting.set(true);
    this.submitError.set(null);

    const body: CreateRun =
      this.mode() === 'scenario'
        ? { scenario: this.chosenScenario() }
        : {
            url: this.url().trim(),
            // Blank means: scan the page and measure whatever turns out to be slowest.
            ...(this.selector().trim() === '' ? {} : { selector: this.selector().trim() }),
          };

    this.api
      .createRun({ ...body, throttling: this.chosenThrottling(), repeats: this.repeats() })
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

/** The API explains refusals in its body; surface that rather than a generic failure. */
function describeHttpError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'error' in error) {
    const body = (error as { error?: { message?: string } }).error;
    if (body?.message) {
      return body.message;
    }
  }
  return 'The run could not be queued. Is the API running?';
}
