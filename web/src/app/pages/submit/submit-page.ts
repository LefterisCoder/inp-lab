import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  type ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { type Connection, CONNECTIONS, type Phone as PhoneChoice, PHONES } from '../../api/throttling-labels';
import { Phone } from '../../phone/phone';
import { RunsStore } from '../../state/runs.store';
import { TestFormStore } from '../../state/test-form.store';
import { VisitCounter } from '../../visits/visit-counter';
import { AboutTheTest } from './about-the-test';

const ICONS = {
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M16 16l4 4',
  pencil: 'M4 20l1-4L16 5l3 3L8 19z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
};

@Component({
  selector: 'app-submit-page',
  imports: [AboutTheTest, FormsModule, Phone],
  templateUrl: './submit-page.html',
  styleUrl: './submit-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SubmitPage {
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly question = viewChild<ElementRef<HTMLElement>>('question');

  private readonly runs = inject(RunsStore);
  private readonly visits = inject(VisitCounter);
  protected readonly form = inject(TestFormStore);

  protected readonly icons = ICONS;
  protected readonly phones = PHONES;
  protected readonly phoneChoices = Object.keys(PHONES) as PhoneChoice[];
  protected readonly connections = CONNECTIONS;
  protected readonly connectionChoices = Object.keys(CONNECTIONS) as Connection[];

  protected readonly heading = computed(
    () =>
      ['Which page should we test?', 'What should we tap?', 'Ready to tap?'][this.form.step() - 1],
  );

  /** The drawing shows what is about to happen: nothing yet, every element, or just one. */
  protected readonly ring = computed(() => {
    if (this.form.step() === 1) return 'none';
    return this.form.scan() && !this.form.sample() ? 'each' : 'one';
  });

  protected readonly samples = computed(() =>
    this.form.catalog.hasValue() ? this.form.catalog.value().scenarios : [],
  );

  /** False in the page as the server sends it, where a button would do nothing yet. */
  protected readonly started = signal(false);

  protected readonly canGoOn = computed(
    () =>
      this.started() &&
      !this.form.submitting() &&
      // Which sample to run is only known once the API has said what there is.
      (!this.form.sample() || this.form.chosenScenario() !== ''),
  );

  constructor() {
    this.form.keepTyped(inject(DOCUMENT).querySelector<HTMLInputElement>('app-submit-page #url')?.value);
    afterNextRender(() => this.started.set(true));

    // The store outlives this page, so an API that was down last time gets another chance.
    if (this.form.catalog.error()) this.form.catalog.reload();
  }

  protected expectationFor(name: string): string | undefined {
    return this.samples().find((option) => option.name === name)?.expectation;
  }

  protected submit(): void {
    if (this.form.step() < 3) {
      this.move(() => this.form.next());
    } else if (this.canGoOn()) {
      const kind = this.form.sample() ? 'sample' : 'page';
      // A refusal is already on the form by the time it arrives here.
      this.form.start().subscribe({
        next: (run) => {
          this.visits.event(`test-started-${kind}`);
          void this.router.navigate(['/runs', run.id]).finally(() => {
            this.runs.follow(run);
            this.form.startOver();
          });
        },
        error: () => undefined,
      });
    }
  }

  /** Keyboard and screen reader users follow along when the question changes. */
  protected move(change: () => void): void {
    const before = this.form.step();
    change();
    if (this.form.step() !== before) {
      afterNextRender(() => this.question()?.nativeElement.focus(), { injector: this.injector });
    }
  }

  protected back(): void {
    this.move(() => this.form.back());
  }

  protected trySample(): void {
    this.move(() => this.form.trySample());
  }
}
