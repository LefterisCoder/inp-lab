import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID } from '@angular/core';
import { API_BASE_URL } from './api-base-url';
import { isTerminal, type Run } from './api.types';

/**
 * Live status for one run over Server-Sent Events.
 *
 * The stream is opened only in the browser: `EventSource` does not exist during
 * server-side rendering, and a server render must finish rather than wait on a socket.
 * The API seeds each stream with the run's current state, so there is no gap between the
 * page's initial fetch and the first event.
 */
@Injectable({ providedIn: 'root' })
export class RunStream {
  private readonly baseUrl = inject(API_BASE_URL);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  /**
   * @returns a teardown function; call it when the component goes away.
   */
  connect(runId: string, onSnapshot: (run: Run) => void, onDropped?: () => void): () => void {
    if (!this.isBrowser) {
      return () => undefined;
    }

    const source = new EventSource(`${this.baseUrl}/api/runs/${runId}/events`);
    let closed = false;

    const close = () => {
      if (!closed) {
        closed = true;
        source.close();
      }
    };

    source.addEventListener('status', (event) => {
      try {
        const run = JSON.parse((event as MessageEvent<string>).data) as Run;
        onSnapshot(run);
        // The API closes the stream once a run is terminal; close our side too so the
        // browser does not try to reconnect to a finished run.
        if (isTerminal(run.status)) {
          close();
        }
      } catch {
        // A malformed frame is not worth tearing the page down for.
      }
    });

    source.addEventListener('error', () => {
      // EventSource reconnects by itself. The page re-reads the run so a status change
      // that happened while the socket was down is not missed.
      if (!closed) {
        onDropped?.();
      }
    });

    return close;
  }
}
