import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** An illustration, not a preview: it never shows the page being measured. */
@Component({
  selector: 'app-phone',
  templateUrl: './phone.html',
  styleUrl: './phone.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true' },
})
export class Phone {
  /** Plays a finger tapping the menu open, over and over. */
  readonly tapping = input(false);
  /** Which element wears the ring: none, the menu, or each in turn. */
  readonly ring = input<'none' | 'one' | 'each'>('none');
}
