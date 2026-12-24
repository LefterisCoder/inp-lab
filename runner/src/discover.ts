/** One thing on the page worth tapping. */
export interface Candidate {
  /** A selector that finds this element again on a fresh load. */
  readonly selector: string;
  /** What a person would call it: its accessible name, or its text. */
  readonly label: string;
  readonly tag: string;
  readonly inViewport: boolean;
}

/** Nothing good comes of tapping more than this; real pages offer about five. */
export const MAX_CANDIDATES = 10;

/**
 * Finds the interactive elements on a page, running in the page itself.
 *
 * Links that leave the page are skipped: tapping one measures a navigation rather than an
 * interaction, the script attribution becomes meaningless, and they outnumber everything
 * else several times over. Anything that navigates despite this is caught after the tap
 * and reported as skipped rather than given a misleading number.
 */
export function findCandidates(limit: number): Candidate[] {
  const SELECTOR = [
    'button',
    '[role=button]',
    '[role=tab]',
    '[role=switch]',
    '[role=menuitem]',
    'summary',
    'select',
    'input:not([type=hidden]):not([type=file])',
    'textarea',
    '[onclick]',
    '[aria-expanded]',
    '[aria-haspopup]',
    'label[for]',
    'a[href]',
  ].join(',');

  const isVisible = (element: Element): boolean => {
    const rect = element.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
  };

  const navigatesAway = (element: Element): boolean => {
    if (element.tagName !== 'A') return false;
    const href = element.getAttribute('href');
    if (href === null || href === '' || href.startsWith('#')) return false;
    if (/^(mailto|tel|javascript):/i.test(href)) return true;
    try {
      const target = new URL(href, location.href);
      return target.href.split('#')[0] !== location.href.split('#')[0];
    } catch {
      return true;
    }
  };

  const isDisabled = (element: Element): boolean =>
    element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true';

  const labelOf = (element: Element): string => {
    const candidates = [
      element.getAttribute('aria-label'),
      element.getAttribute('title'),
      element.getAttribute('alt'),
      element.getAttribute('placeholder'),
      (element as HTMLElement).innerText,
      element.textContent,
      element.getAttribute('name'),
    ];
    for (const value of candidates) {
      const text = value?.replace(/\s+/g, ' ').trim();
      if (text) return text.slice(0, 60);
    }
    return element.tagName.toLowerCase();
  };

  /** Prefers an id, then a short path, so the element is findable after a reload. */
  const selectorOf = (element: Element): string | null => {
    const id = element.getAttribute('id');
    if (id && /^[A-Za-z][\w-]*$/.test(id) && document.querySelectorAll(`#${id}`).length === 1) {
      return `#${id}`;
    }

    const parts: string[] = [];
    let node: Element | null = element;
    while (node && node !== document.body && parts.length < 5) {
      const tag = node.tagName.toLowerCase();
      const parent: Element | null = node.parentElement;
      if (!parent) break;

      const siblings = [...parent.children].filter((child) => child.tagName === node!.tagName);
      const part = siblings.length === 1 ? tag : `${tag}:nth-of-type(${siblings.indexOf(node) + 1})`;
      parts.unshift(part);

      const parentId = parent.getAttribute('id');
      if (parentId && /^[A-Za-z][\w-]*$/.test(parentId)) {
        parts.unshift(`#${parentId}`);
        break;
      }
      node = parent;
    }

    if (parts.length === 0) return null;
    const selector = parts.join(' > ');
    // Only useful if it finds exactly this element again.
    try {
      return document.querySelectorAll(selector).length === 1 ? selector : null;
    } catch {
      return null;
    }
  };

  const found: Candidate[] = [];
  const seen = new Set<string>();

  for (const element of document.querySelectorAll(SELECTOR)) {
    if (!isVisible(element) || isDisabled(element) || navigatesAway(element)) continue;

    const selector = selectorOf(element);
    if (selector === null || seen.has(selector)) continue;
    seen.add(selector);

    const rect = element.getBoundingClientRect();
    found.push({
      selector,
      label: labelOf(element),
      tag: element.tagName.toLowerCase(),
      inViewport: rect.top < innerHeight && rect.bottom > 0,
    });
  }

  // What a visitor can see comes first; everything else keeps document order.
  found.sort((a, b) => Number(b.inViewport) - Number(a.inViewport));
  return found.slice(0, limit);
}
