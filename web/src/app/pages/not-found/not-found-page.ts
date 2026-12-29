import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink],
  template: `
    <h1>There is no such page</h1>
    <p class="lede">The address may be mistyped, or the page may have moved.</p>
    <p><a class="btn btn-primary" routerLink="/">Test a page</a></p>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotFoundPage {}
