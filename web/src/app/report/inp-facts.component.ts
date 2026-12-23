import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnDestroy,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { INP_FACTS } from './inp-facts';

/** How long each fact stays up. Long enough to read without hurrying. */
const ROTATE_MS = 9000;

/**
 * Rotates facts about INP while a run is measuring.
 *
 * Deliberately not a live region: this is reading material, and announcing it every nine
 * seconds would interrupt someone trying to follow the run's actual progress. Rotation
 * stops entirely when the visitor has asked for reduced motion.
 */
@Component({
  selector: 'app-inp-facts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside class="facts" aria-labelledby="facts-heading">
      <h3 id="facts-heading">While you wait: about INP</h3>
      <p class="fact-heading">{{ fact().heading }}</p>
      <p class="fact-body">{{ fact().body }}</p>
      <p class="fact-foot">
        INP is a field metric from real visits. This run reports
        <strong>lab interaction latency</strong>, which is not the same number.
      </p>
    </aside>
  `,
  styles: `
    .facts {
      border-top: 1px solid var(--line);
      padding-top: 18px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    h3 {
      margin: 0;
      font-size: 0.75rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--ink-muted);
    }
    .fact-heading {
      margin: 4px 0 0;
      font-weight: 600;
    }
    .fact-body {
      margin: 0;
      max-width: 62ch;
      color: var(--ink-muted);
      text-wrap: pretty;
    }
    .fact-foot {
      margin: 6px 0 0;
      font-size: 0.8125rem;
      color: var(--ink-muted);
    }
  `,
})
export class InpFacts implements OnDestroy {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly index = signal(0);
  private timer: ReturnType<typeof setInterval> | undefined;

  protected readonly fact = computed(() => INP_FACTS[this.index() % INP_FACTS.length]!);

  constructor() {
    if (!this.isBrowser) {
      return;
    }
    // Start somewhere different each visit, so a short run is not always the same fact.
    this.index.set(Math.floor(Math.random() * INP_FACTS.length));

    const stillMoving = !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (stillMoving) {
      this.timer = setInterval(() => this.index.update((value) => value + 1), ROTATE_MS);
    }
  }

  ngOnDestroy(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
  }
}
