'use client';

/**
 * Reusable Tabs (Phase UX-1) — accessible tablist with keyboard arrow support.
 */
import { ReactNode, useRef } from 'react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';

export interface TabItem<T extends string = string> {
  id: T;
  label: ReactNode;
}

interface TabsProps<T extends string> {
  items: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
  /** Keep the tab row on one line and scroll horizontally on narrow screens. */
  scrollable?: boolean;
  /** Tighter padding and type for dense workspace tab rows. */
  compact?: boolean;
  /** `pills` renders the segmented control used by the Reports header. */
  variant?: 'underline' | 'pills';
  /** Accessible name for the tab list. */
  ariaLabel?: string;
}

export function Tabs<T extends string>({ items, value, onChange, className, scrollable = false, compact = false, variant = 'underline', ariaLabel }: TabsProps<T>) {
  const { t, dir } = useI18n();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  const moveTo = (index: number) => {
    const next = (index + items.length) % items.length;
    onChange(items[next].id);
    refs.current[items[next].id]?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    // Arrow keys follow the visual direction: in RTL, ArrowLeft moves to the next tab.
    const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    const backward = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      moveTo(e.key === 'Home' ? 0 : items.length - 1);
      return;
    }
    const step = (e.key === forward && 1) || (e.key === backward && -1) || 0;
    if (!step) return;
    e.preventDefault();
    moveTo(index + step);
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel ?? t('common.sections')}
      className={cn(
        'flex',
        variant === 'pills' ? 'gap-0.5 rounded-xl border border-line bg-surface-muted p-[3px]' : 'border-b border-line',
        variant !== 'pills' && (compact ? 'gap-0.5' : 'gap-1'),
        scrollable ? 'flex-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : 'flex-wrap',
        className,
      )}
    >
      {items.map((t, i) => (
        <button
          key={t.id}
          ref={(el) => { refs.current[t.id] = el; }}
          type="button"
          role="tab"
          id={`tab-${t.id}`}
          aria-selected={value === t.id}
          tabIndex={value === t.id ? 0 : -1}
          onKeyDown={(e) => onKeyDown(e, i)}
          onClick={() => onChange(t.id)}
          className={cn(
            'whitespace-nowrap font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40',
            variant === 'pills'
              ? 'rounded-lg border border-transparent transition-colors'
              : 'border-b-2',
            compact ? 'px-2.5 py-1.5 text-[13px]' : 'px-3 py-2 text-sm',
            variant !== 'pills' && !scrollable && '-mb-px',
            variant === 'pills' && (value === t.id
              ? 'border-line bg-surface text-brand shadow-sm'
              : 'text-ink-muted hover:bg-surface/60 hover:text-ink'),
            variant === 'underline' && (value === t.id ? 'border-brand text-brand' : 'border-transparent text-ink-muted hover:text-ink'),
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
