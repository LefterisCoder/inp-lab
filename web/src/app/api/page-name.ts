/** An address as people say it: no protocol, no www, no closing slash. */
export function pageName(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
}

/** What to call a run's page; the bundled samples only have a short name. */
export function runName({ url, scenario }: { url: string | null; scenario: string | null }): string {
  return url ? pageName(url) : `Sample: ${(scenario ?? 'unknown').replaceAll('-', ' ')}`;
}

/** For names shown large or in a narrow column: lets a long address break after a slash. */
export function breakable(name: string): string {
  return name.replaceAll('/', '/\u200b');
}
