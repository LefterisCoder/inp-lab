import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { INP_FACTS } from './inp-facts';

/** Short facts about INP to leaf through while a run is measuring. Nothing moves by itself. */
@Component({
  selector: 'app-inp-facts',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-labelledby="facts-heading">
      <div class="head">
        <h2 id="facts-heading">While you wait: INP in short</h2>
        <div class="pager">
          <button type="button" aria-label="Previous tip" (click)="move(-1)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
          <span>{{ index() + 1 }} of {{ count }}</span>
          <button type="button" aria-label="Next tip" (click)="move(1)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
          </button>
        </div>
      </div>
      <div class="fact" aria-live="polite">
        <h3>{{ fact().heading }}</h3>
        <p>{{ fact().body }}</p>
      </div>
      <a routerLink="/inp">Read more about INP</a>
    </section>
  `,
  styles: `
    section {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 18px 20px 22px 26px;
      border-radius: 28px;
      background: var(--surface);
      text-align: left;
    }
    .head,
    .pager {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    h2 {
      margin: 0;
      color: var(--ink-muted);
      font-size: 15px;
      font-weight: 600;
    }
    .pager span {
      min-width: 44px;
      text-align: center;
      font-size: 15px;
      font-weight: 600;
      white-space: nowrap;
    }
    button {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      padding: 0;
      border-radius: 50%;
      background: var(--page);
      color: var(--ink);
    }
    button:focus-visible {
      outline: 3px solid var(--accent);
      outline-offset: 3px;
    }
    svg {
      width: 20px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2.5;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .fact {
      min-height: 82px;
    }
    h3 {
      margin: 0 0 4px;
      font-size: 20px;
      font-weight: 800;
      line-height: 1.3;
      letter-spacing: -0.01em;
    }
    p {
      margin: 0;
      text-wrap: pretty;
    }
    @media (max-width: 480px) {
      .fact {
        min-height: 106px;
      }
    }
  `,
})
export class InpFacts {
  protected readonly count = INP_FACTS.length;
  protected readonly index = signal(0);
  protected readonly fact = computed(() => INP_FACTS[this.index()]!);

  protected move(by: number): void {
    this.index.update((index) => (index + by + this.count) % this.count);
  }
}
