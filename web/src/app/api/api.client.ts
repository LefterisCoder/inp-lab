import { HttpClient, httpResource } from '@angular/common/http';
import { inject, Injectable, type Signal } from '@angular/core';
import { API_BASE_URL } from './api-base-url';
import type { Catalog, CreateRun, Run, RunRow } from './api.types';

@Injectable({ providedIn: 'root' })
export class ApiClient {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  url(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  catalogResource() {
    return httpResource<Catalog>(() => this.url('/api/scenarios'));
  }

  /** Resolves to undefined while the id signal is empty, which keeps SSR quiet. */
  runResource(id: Signal<string | undefined>) {
    return httpResource<Run>(() => {
      const runId = id();
      return runId ? this.url(`/api/runs/${runId}`) : undefined;
    });
  }

  getRun(id: string) {
    return this.http.get<Run>(this.url(`/api/runs/${id}`));
  }

  stopRun(id: string) {
    return this.http.put<Run>(this.url(`/api/runs/${id}/stop`), null);
  }

  /** Asks for nothing until someone wants the list. */
  recentRunsResource(wanted: Signal<boolean>, limit = 20) {
    return httpResource<RunRow[]>(() =>
      wanted() ? this.url(`/api/runs?limit=${limit}`) : undefined,
    );
  }

  createRun(body: CreateRun) {
    return this.http.post<Run>(this.url('/api/runs'), body);
  }
}
