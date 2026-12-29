import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Says what the code does. Change it together with whatever stores or sends something new. */
@Component({
  selector: 'app-privacy-page',
  templateUrl: './privacy-page.html',
  styleUrl: './privacy-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PrivacyPage {}
