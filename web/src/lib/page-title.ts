/**
 * Route → page title (i18n key).
 *
 * A client-side app keeps one document title unless every screen updates it, so
 * screen-reader users lose the "where am I?" cue after navigation. This maps the
 * current pathname to the navigation label of the longest matching section, so
 * detail pages (for example /assets/<id>) still announce their section.
 *
 * Pure and framework-free: the shell calls it with NAV_SECTIONS, tests call it
 * with a small fixture.
 */
import type { NavSection } from './navigation';

/** Strips query/hash and trailing slashes so "/assets/" matches "/assets". */
function normalize(pathname: string): string {
  const clean = (pathname.split(/[?#]/, 1)[0] ?? '').replace(/\/+$/, '');
  return clean === '' ? '/' : clean;
}

/**
 * Returns the i18n label key of the closest navigation item, or null when the
 * path is outside the menu (login, not-found...).
 */
export function pageTitleKey(pathname: string, sections: NavSection[]): string | null {
  const path = normalize(pathname);
  let best: string | null = null;
  let bestLength = -1;
  for (const section of sections) {
    for (const item of section.items) {
      const href = normalize(item.href);
      const matches = path === href || path.startsWith(`${href}/`);
      // Longest href wins: /asset-types must not be shadowed by /assets.
      if (matches && href.length > bestLength) {
        best = item.label;
        bestLength = href.length;
      }
    }
  }
  return best;
}
