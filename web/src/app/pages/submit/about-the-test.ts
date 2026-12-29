import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** What the test does, for visitors who want to know before they type anything. */
@Component({
  selector: 'app-about-the-test',
  imports: [RouterLink],
  templateUrl: './about-the-test.html',
  styleUrl: './about-the-test.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AboutTheTest {}
