import { describe, expect, it } from 'vitest';
import { pageTitleKey } from './page-title';
import type { NavSection } from './navigation';

// A tiny fixture keeps the test independent of icons/permissions.
const sections = [
  {
    title: 'nav.overview',
    items: [
      { label: 'nav.dashboard', href: '/dashboard' },
      { label: 'nav.notifications', href: '/notifications' },
    ],
  },
  {
    title: 'nav.operations',
    items: [
      { label: 'nav.assets', href: '/assets' },
      { label: 'nav.fieldInventory', href: '/field-inventory' },
      { label: 'nav.inventory', href: '/inventory' },
    ],
  },
  {
    title: 'nav.masterData',
    items: [{ label: 'nav.assetTypes', href: '/asset-types' }],
  },
  {
    title: 'nav.administration',
    items: [{ label: 'nav.settings', href: '/settings' }],
  },
] as unknown as NavSection[];

describe('pageTitleKey', () => {
  it('matches an exact route', () => {
    expect(pageTitleKey('/dashboard', sections)).toBe('nav.dashboard');
  });

  it('keeps the section title on detail pages', () => {
    expect(pageTitleKey('/assets/7f05-4a1b', sections)).toBe('nav.assets');
    expect(pageTitleKey('/inventory/cycle-1/record/record-2', sections)).toBe('nav.inventory');
  });

  it('does not confuse a prefix with a longer sibling', () => {
    expect(pageTitleKey('/asset-types', sections)).toBe('nav.assetTypes');
    expect(pageTitleKey('/asset-types/42', sections)).toBe('nav.assetTypes');
    expect(pageTitleKey('/field-inventory', sections)).toBe('nav.fieldInventory');
  });

  it('ignores a trailing slash, a query string and a hash', () => {
    expect(pageTitleKey('/settings/', sections)).toBe('nav.settings');
    expect(pageTitleKey('/assets?page=2', sections)).toBe('nav.assets');
    expect(pageTitleKey('/assets#top', sections)).toBe('nav.assets');
  });

  it('returns null outside the navigation menu', () => {
    expect(pageTitleKey('/login', sections)).toBeNull();
    expect(pageTitleKey('/', sections)).toBeNull();
  });
});
