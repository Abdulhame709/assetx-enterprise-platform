'use client';

import { useEffect, useRef, useState, ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { useSession } from '@/lib/auth/session-context';
import { Sidebar } from './Sidebar';
import { CrumbTitleProvider } from '@/lib/crumb-title';
import { Topbar } from './Topbar';
import { Spinner } from '@/components/ui/Button';
import { SkipLink } from '@/components/ui/SkipLink';
import { Drawer } from '@/components/ui/Drawer';
import { useI18n } from '@/lib/i18n';
import { NAV_SECTIONS } from '@/lib/navigation';
import { pageTitleKey } from '@/lib/page-title';

/** AppShell — authenticated application layout: sidebar + topbar + content. */
export function AppShell({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const [mobileNav, setMobileNav] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);

  useEffect(() => {
    try { setNavCollapsed(localStorage.getItem('assetx.nav.collapsed') === '1'); } catch { /* private mode */ }
  }, []);

  const toggleNav = () => setNavCollapsed((current) => {
    const next = !current;
    try { localStorage.setItem('assetx.nav.collapsed', next ? '1' : '0'); } catch { /* private mode */ }
    return next;
  });

  // Orientation for assistive tech: announce the new section and give the tab a
  // real title (the app is client-rendered, so the document title otherwise
  // never changes). The label comes from the sidebar config, which also covers
  // detail pages such as /assets/<id>.
  const titleKey = pageTitleKey(pathname, NAV_SECTIONS);
  const routeTitle = titleKey ? t(titleKey) : null;
  const mainRef = useRef<HTMLElement>(null);
  const previousPath = useRef(pathname);

  // The document title drives Next's built-in route announcer (it reads
  // document.title first, then the <h1>), so keeping it current is what makes
  // client-side navigation speak the new section. Writing it once is not
  // enough: React re-applies the static metadata title on route transitions,
  // so keep the single <title> node in sync instead of creating a second one.
  useEffect(() => {
    if (!routeTitle) return;
    const full = `${routeTitle} · AssetX`;
    const apply = () => {
      const title = document.head.querySelector('title');
      if (title && title.textContent !== full) title.textContent = full;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [routeTitle]);

  // Moving focus to <main> after a route change puts the virtual cursor at the
  // start of the new content instead of leaving it on <body>.
  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    mainRef.current?.focus();
  }, [pathname]);

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login');
  }, [status, router]);

  if (status === 'loading') {
    return (
      <div className="flex h-screen items-center justify-center bg-surface" aria-label={t('session.loading')} role="status">
        <Spinner className="h-8 w-8 text-brand" />
      </div>
    );
  }

  if (status === 'unauthenticated') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-muted p-4">
        <div className="w-full max-w-md rounded-2xl border border-line bg-surface-raised p-6 text-center shadow-card">
          <h1 className="text-lg font-semibold text-ink">{t('session.requiredTitle')}</h1>
          <p className="mt-2 text-sm text-ink-muted">{t('session.requiredDescription')}</p>
          <Link href="/login" className="mt-5 inline-flex min-h-10 items-center justify-center rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-fg transition hover:bg-brand-hover focus:outline-none focus:ring-2 focus:ring-brand/40">
            {t('session.openLogin')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <CrumbTitleProvider>
    <div className="flex h-screen overflow-hidden bg-surface-raised">
      <SkipLink />
      {/* Desktop sidebar */}
      <div className="print-hide hidden lg:block">
        <Sidebar collapsed={navCollapsed} onToggleCollapsed={toggleNav} />
      </div>
      {/* Mobile sidebar */}
      <div className="lg:hidden">
        <Drawer open={mobileNav} onClose={() => setMobileNav(false)} label={t('common.mainNavigation')}>
          <Sidebar onNavigate={() => setMobileNav(false)} />
        </Drawer>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenu={() => setMobileNav(true)} />
        <main ref={mainRef} id="main-content" key={pathname} tabIndex={0} className="ax-workspace flex-1 overflow-y-auto p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/30 md:p-4 lg:p-5">
          {children}
        </main>
      </div>
    </div>
    </CrumbTitleProvider>
  );
}
