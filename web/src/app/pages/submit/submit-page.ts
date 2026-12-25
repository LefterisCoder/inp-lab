import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
  type WritableSignal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiClient } from '../../api/api.client';
import type { CreateRun } from '../../api/api.types';
import { throttlingLabel } from '../../api/throttling-labels';
import { Phone } from '../../phone/phone';

type Step = 1 | 2 | 3;

/** What the API accepts. */
const MAX_REPEATS = 25;

const ICONS = {
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M16 16l4 4',
  pencil: 'M4 20l1-4L16 5l3 3L8 19z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
};

@Component({
  selector: 'app-submit-page',
  imports: [FormsModule, Phone],
  templateUrl: './submit-page.html',
  styleUrl: './submit-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubmitPage {
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly question = viewChild<ElementRef<HTMLElement>>('question');

  protected readonly icons = ICONS;
  protected readonly catalog = this.api.catalogResource();

  protected readonly step = signal<Step>(1);
  /** True for a bundled sample page, which has nothing to choose in step 2. */
  protected readonly sample = signal(false);
  protected readonly scenario = signal('');
  protected readonly url = signal('');
  /** True to let the run find the slowest element rather than naming one. */
  protected readonly scan = signal(true);
  protected readonly selector = signal('');
  protected readonly throttling = signal('');
  protected readonly repeats = signal(5);

  protected readonly submitting = signal(false);
  protected readonly problem = signal('');

  protected readonly heading = computed(
    () => ['Which page should we test?', 'What should we tap?', 'Ready to tap?'][this.step() - 1],
  );

  protected chosenScenario(): string {
    return this.scenario() || this.catalog.value()?.scenarios[0]?.name || '';
  }

  protected chosenThrottling(): string {
    return this.throttling() || this.catalog.value()?.defaultThrottling || '';
  }

  protected expectationFor(name: string): string | undefined {
    return this.catalog.value()?.scenarios.find((option) => option.name === name)?.expectation;
  }

  protected readonly throttlingLabel = throttlingLabel;

  /** Changes an answer, and drops a complaint that was about the old one. */
  protected edit<T>(answer: WritableSignal<T>, value: T): void {
    answer.set(value);
    this.problem.set('');
  }

  protected changeTaps(by: number): void {
    this.edit(this.repeats, Math.min(MAX_REPEATS, Math.max(1, this.repeats() + by)));
  }

  protected trySample(): void {
    this.sample.set(true);
    this.goTo(3);
  }

  protected back(): void {
    this.goTo(this.step() === 3 && !this.sample() ? 2 : 1);
    this.sample.set(false);
  }

  protected next(): void {
    if (this.step() === 1) {
      if (!/^https?:\/\/[^\s.]+\.\S+$/i.test(this.url().trim())) {
        this.problem.set('That address does not look right. Start with https://');
        return;
      }
      this.goTo(2);
    } else if (this.step() === 2) {
      if (!this.scan() && this.selector().trim() === '') {
        this.problem.set('Type the selector of what we should tap.');
        return;
      }
      this.goTo(3);
    } else {
      this.submit();
    }
  }

  private goTo(step: Step): void {
    this.problem.set('');
    this.step.set(step);
    // Keyboard and screen reader users follow along to the new question.
    afterNextRender(() => this.question()?.nativeElement.focus(), { injector: this.injector });
  }

  private submit(): void {
    if (this.submitting()) return;

    this.submitting.set(true);
    this.problem.set('');

    const body: CreateRun = this.sample()
      ? { scenario: this.chosenScenario() }
      : {
          url: this.url().trim(),
          // No selector means: scan the page and measure whatever turns out to be slowest.
          ...(this.scan() ? {} : { selector: this.selector().trim() }),
        };

    this.api
      .createRun({ ...body, throttling: this.chosenThrottling(), repeats: this.repeats() })
      .subscribe({
        next: (run) => {
          void this.router.navigate(['/runs', run.id]);
        },
        error: (error: unknown) => {
          this.submitting.set(false);
          this.problem.set(describeHttpError(error));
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
