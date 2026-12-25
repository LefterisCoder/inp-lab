import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';
import { isTerminal } from '../api/api.types';
import { runName } from '../api/page-name';
import { stepOf } from '../api/progress';
import { RunsStore } from '../state/runs.store';

/**
 * The way back to the visitor's own test from every other page: where it is while it runs, and
 * that it is done once it is. It goes when the results have been seen.
 */
@Component({
  selector: 'app-test-bar',
  imports: [DecimalPipe, RouterLink],
  templateUrl: './test-bar.html',
  styleUrl: './test-bar.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TestBar {
  private readonly router = inject(Router);
  private readonly store = inject(RunsStore);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );

  private readonly onItsPage = computed(() => this.url().startsWith(`/runs/${this.store.mine()?.id}`));

  /** The test to show, which is none on the page that already shows it. */
  protected readonly run = computed(() => (this.onItsPage() ? undefined : this.store.mine()));

  protected readonly done = computed(() => {
    const run = this.run();
    return run !== undefined && isTerminal(run.status);
  });

  /** The ring's filled part, out of 100. */
  protected readonly filled = computed(() => {
    const progress = this.run()?.progress;
    if (this.done()) return 100;
    return progress?.total ? (100 * progress.completed) / progress.total : 0;
  });

  protected readonly runName = runName;
  protected readonly stepOf = stepOf;

  constructor() {
    effect(() => {
      const mine = this.store.mine();
      if (!mine || !isTerminal(mine.status)) return;
      // Whoever stopped a test knows, and has nothing to come back to.
      if (this.onItsPage() || mine.status === 'STOPPED') this.store.forgetMine();
    });
  }

  protected dismiss(): void {
    this.store.forgetMine();
  }
}
