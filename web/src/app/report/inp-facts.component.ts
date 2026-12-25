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
      gap: 12px;
      padding: 24px;
      border-radius: var(--radius-l);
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
      font-size: var(--text-m);
      font-weight: 600;
    }
    .pager span {
      min-width: 44px;
      text-align: center;
      font-variant-numeric: tabular-nums;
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
      transition: background-color 150ms var(--ease);
    }
    button:hover {
      background: var(--line);
    }
    svg {
      width: 20px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .fact {
      min-height: 80px;
    }
    h3 {
      margin: 0 0 4px;
      font-size: var(--text-xl);
      font-weight: 800;
      line-height: 1.3;
    }
    p {
      margin: 0;
      text-wrap: pretty;
    }
    @media (max-width: 480px) {
      .fact {
        min-height: 104px;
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
