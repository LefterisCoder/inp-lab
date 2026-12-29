import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ICONS } from '../../icons';

/** The page's parts, in order; each id is also the anchor its contents link to. */
const SECTIONS = [
  { id: 'confirm', title: '1. Confirm there is a problem' },
  { id: 'find', title: '2. Find the slow tap' },
  { id: 'part', title: '3. See which part is long' },
  { id: 'fix', title: '4. Apply the fix that fits' },
  { id: 'check', title: '5. Check that it worked' },
  { id: 'sources', title: 'Read more' },
] as const;

// The examples are kept out of the template, where braces would be read as Angular syntax.
const FIELD = `import { onINP } from 'web-vitals/attribution';

onINP(({ value, attribution }) => {
  const { interactionTarget, inputDelay,
    processingDuration, presentationDelay } = attribution;

  navigator.sendBeacon('/your-endpoint', JSON.stringify({
    value, interactionTarget, inputDelay,
    processingDuration, presentationDelay,
  }));
});`;

const CHANGE_FIRST = `// Slow: nothing shows until all of it is done.
addButton.addEventListener('click', () => {
  recalculateBasket();
  sendAnalytics();
  addButton.textContent = 'Added';
});

// Quick: the visitor sees the change, then the work starts.
addButton.addEventListener('click', () => {
  addButton.textContent = 'Added';

  requestAnimationFrame(() => {
    setTimeout(() => {
      recalculateBasket();
      sendAnalytics();
    });
  });
});`;

const SEARCH = `let waiting;

searchBox.addEventListener('input', () => {
  clearTimeout(waiting);
  // Filters once the visitor pauses, not on every key.
  waiting = setTimeout(() => {
    showResults(filter(products, searchBox.value));
  }, 200);
});`;

const LAYOUT = `// Slow: each read makes the browser lay out the page again.
for (const card of cards) {
  card.style.height = card.parentElement.offsetHeight + 'px';
}

// Quick: read everything first, then change everything.
const heights = cards.map((card) => card.parentElement.offsetHeight);
cards.forEach((card, i) => {
  card.style.height = heights[i] + 'px';
});`;

const OFF_SCREEN = `.product-section {
  content-visibility: auto;
  /* About how tall it is, so the scrollbar does not jump. */
  contain-intrinsic-size: auto 600px;
}`;

/** The way from a bad score to a better one. What INP is, the page about INP explains. */
@Component({
  selector: 'app-fix-page',
  imports: [RouterLink],
  templateUrl: './fix-page.html',
  styleUrl: '../guide.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FixPage {
  protected readonly sections = SECTIONS;
  protected readonly icons = ICONS;
  protected readonly field = FIELD;
  protected readonly changeFirst = CHANGE_FIRST;
  protected readonly search = SEARCH;
  protected readonly layout = LAYOUT;
  protected readonly offScreen = OFF_SCREEN;
}
