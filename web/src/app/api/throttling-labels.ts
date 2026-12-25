/** Plain names for the API's profiles; one missing here is shown under its own name. */
const THROTTLING_LABELS: Record<string, string> = {
  'mobile-slow-4g': 'Slow phone on slow 4G',
  'mobile-cpu-only': 'Slow phone on a fast connection',
  none: 'Fast desktop computer',
};

export function throttlingLabel(name: string): string {
  return THROTTLING_LABELS[name] ?? name;
}
