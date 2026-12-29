import {
  afterNextRender,
  effect,
  inject,
  Injectable,
  Injector,
  signal,
  type WritableSignal,
} from '@angular/core';
import { type Observable, tap } from 'rxjs';
import { ApiClient } from '../api/api.client';
import type { CreateRun, Run } from '../api/api.types';
import { type Connection, CONNECTIONS, type Phone, PHONES, PROFILES } from '../api/throttling-labels';

type Step = 1 | 2 | 3;

/** What the API accepts. */
const MAX_REPEATS = 25;

const STORAGE_KEY = 'inp-lab.test-form';

/**
 * The answers to the measure page's three questions. They live outside the page, so leaving
 * it and coming back, or testing the same address again, does not mean starting over. They are
 * also kept in the tab's session storage, which survives a refresh and goes with the tab.
 */
@Injectable({ providedIn: 'root' })
export class TestFormStore {
  private readonly api = inject(ApiClient);

  readonly catalog = this.api.catalogResource();

  readonly step = signal<Step>(1);
  /** True for a bundled sample page, which has nothing to choose in step 2. */
  readonly sample = signal(false);
  readonly scenario = signal('');
  readonly url = signal('');
  /** True to let the run find the slowest element rather than naming one. */
  readonly scan = signal(true);
  readonly selector = signal('');
  readonly phone = signal<Phone>('everyday');
  readonly connection = signal<Connection>('slow4g');
  readonly repeats = signal(5);

  readonly submitting = signal(false);
  readonly problem = signal('');

  constructor() {
    const injector = inject(Injector);
    // The server renders an empty form and hydration expects to find it, so the saved answers
    // go in only once that is done. Never runs on the server.
    afterNextRender(() => {
      this.restore();
      effect(() => this.save(), { injector });
    });
  }

  chosenScenario(): string {
    const first = this.catalog.hasValue() ? this.catalog.value().scenarios[0]?.name : undefined;
    return this.scenario() || first || '';
  }

  /** Takes over an address typed before the page's scripts had started. */
  keepTyped(url: string | undefined): void {
    if (url) this.url.set(url);
  }

  /** Changes an answer, and drops a complaint that was about the old one. */
  edit<T>(answer: WritableSignal<T>, value: T): void {
    answer.set(value);
    this.problem.set('');
  }

  changeTaps(by: number): void {
    this.edit(this.repeats, Math.min(MAX_REPEATS, Math.max(1, this.repeats() + by)));
  }

  trySample(): void {
    this.sample.set(true);
    this.goTo(3);
  }

  back(): void {
    this.goTo(this.step() === 3 && !this.sample() ? 2 : 1);
    this.sample.set(false);
  }

  /** Moves past step 1 or 2, unless its answer is missing something. */
  next(): void {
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
    }
  }

  /** Queues the run. Call `startOver` once its page is showing. */
  start(): Observable<Run> {
    this.submitting.set(true);
    this.problem.set('');

    const body: CreateRun = this.sample()
      ? { scenario: this.chosenScenario() }
      : {
          url: this.url().trim(),
          // No selector means: scan the page and measure whatever turns out to be slowest.
          ...(this.scan() ? {} : { selector: this.selector().trim() }),
        };

    return this.api
      .createRun({ ...body, throttling: PROFILES[this.phone()][this.connection()], repeats: this.repeats() })
      .pipe(
        tap({
          error: (error: unknown) => {
            this.submitting.set(false);
            this.problem.set(describeHttpError(error));
          },
        }),
      );
  }

  /** Back to the first question for the next test, with the answers still filled in. */
  startOver(): void {
    this.submitting.set(false);
    this.sample.set(false);
    this.goTo(1);
  }

  private save(): void {
    const answers = {
      step: this.step(),
      sample: this.sample(),
      scenario: this.scenario(),
      url: this.url(),
      scan: this.scan(),
      selector: this.selector(),
      phone: this.phone(),
      connection: this.connection(),
      repeats: this.repeats(),
    };
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(answers));
    } catch {
      // Storage can be blocked or full; the form works without it.
    }
  }

  /** Takes over only what still makes sense: an older version may have saved something else. */
  private restore(): void {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
      const { step, phone, connection, repeats } = saved;
      if (step === 1 || step === 2 || step === 3) this.step.set(step);
      if (typeof phone === 'string' && phone in PHONES) this.phone.set(phone as Phone);
      if (typeof connection === 'string' && connection in CONNECTIONS) {
        this.connection.set(connection as Connection);
      }
      if (Number.isInteger(repeats)) this.changeTaps((repeats as number) - this.repeats());
      for (const answer of ['scenario', 'url', 'selector'] as const) {
        const value = saved[answer];
        // Whatever is there by now was typed just before this, and is newer.
        if (typeof value === 'string' && !this[answer]()) this[answer].set(value);
      }
      for (const answer of ['sample', 'scan'] as const) {
        const value = saved[answer];
        if (typeof value === 'boolean') this[answer].set(value);
      }
    } catch {
      // Nothing readable was saved, so the form starts empty.
    }
  }

  private goTo(step: Step): void {
    this.problem.set('');
    this.step.set(step);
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
