'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Boxes, Building2, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { visibleSections } from '@/lib/navigation';
import { useSession } from '@/lib/auth/session-context';
import { useI18n } from '@/lib/i18n';
import { useBranding } from '@/features/settings/branding';

interface SidebarProps {
  onNavigate?: () => void;
  /** Desktop icon-only mode. The mobile drawer always renders expanded. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}

/** Sidebar — permission-driven navigation on the dark sidebar surface. */
export function Sidebar({ onNavigate, collapsed = false, onToggleCollapsed }: SidebarProps) {
  const { can, session } = useSession();
  const { t } = useI18n();
  const pathname = usePathname();
  const branding = useBranding();
  const sections = visibleSections(can);
  const CollapseIcon = collapsed ? ChevronsRight : ChevronsLeft;

  return (
    <aside
      className={cn(
        'flex h-full flex-col border-e border-sidebar-line bg-sidebar text-sidebar-ink transition-[width] duration-200',
        collapsed ? 'w-16' : 'w-72',
      )}
    >
      <div className={cn('flex items-center gap-3 border-b border-sidebar-line px-5', collapsed ? 'h-14 justify-center px-2' : 'h-[60px]')}>
        {branding?.logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={branding.logo} alt="" className="h-8 w-8 shrink-0 rounded-xl bg-white object-contain p-1 shadow-button" />
        ) : (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand text-brand-fg shadow-button">
            <Boxes className="h-4 w-4" />
          </span>
        )}
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold text-sidebar-ink">{branding?.organization_name || 'AssetX'}</span>
            <span className="block truncate text-[10px] font-medium text-sidebar-muted">{branding?.organization_name ? 'AssetX' : t('shell.tagline')}</span>
          </div>
        )}
        {onToggleCollapsed && !collapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="rounded-md p-1 text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60"
            aria-label={t('sidebar.collapse')}
            title={t('sidebar.collapse')}
          >
            <CollapseIcon className="h-4 w-4" />
          </button>
        )}
      </div>

      {onToggleCollapsed && collapsed && (
        <button
          type="button"
          onClick={onToggleCollapsed}
          className="mx-2 mt-2 flex h-8 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60"
          aria-label={t('sidebar.expand')}
          title={t('sidebar.expand')}
        >
          <CollapseIcon className="h-4 w-4" />
        </button>
      )}

      <nav className={cn('ax-sidebar-scroll flex-1 overflow-y-auto py-3', collapsed ? 'px-1.5' : 'px-3')} aria-label={t('common.mainNavigation')}>
        {sections.map((section) => (
          <div key={section.title} className={collapsed ? 'mb-2' : 'mb-4'}>
            {!collapsed && <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wide text-sidebar-muted">{t(section.title)}</p>}
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                const text = t(item.label);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      aria-label={collapsed ? text : undefined}
                      title={collapsed ? text : undefined}
                      className={cn(
                        'relative flex items-center rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60',
                        collapsed ? 'h-9 justify-center px-0' : 'min-h-9 gap-2.5 px-3 py-1.5',
                        active ? 'bg-sidebar-hover text-sidebar-ink' : 'text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink',
                      )}
                    >
                      {active && <span aria-hidden className="absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-brand" />}
                      <Icon className={cn('h-4 w-4 shrink-0', active && 'text-brand')} />
                      {!collapsed && <span className="truncate">{text}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className={cn('border-t border-sidebar-line', collapsed ? 'p-1.5' : 'p-3')}>
        <div className={cn('flex items-center gap-2 rounded-lg bg-sidebar-hover', collapsed ? 'justify-center p-1.5' : 'px-3 py-1.5')}>
          <Building2 className="h-4 w-4 shrink-0 text-sidebar-muted" />
          {!collapsed && <span className="truncate text-[11px] font-medium text-sidebar-muted">{session?.tenant.name ?? t('common.tenant')}</span>}
        </div>
      </div>
    </aside>
  );
}
