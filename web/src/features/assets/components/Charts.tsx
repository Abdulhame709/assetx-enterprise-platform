'use client';

import { AnalyticsBucket } from '../types';
import { useI18n } from '@/lib/i18n';

const PALETTE = ['#C8853F', '#2F6F73', '#D9A441', '#5B8C5A', '#8B5E83', '#B5483A', '#7A7567'];

/** Simple horizontal bar distribution (category/location). */
export function BarList({ data, max }: { data: AnalyticsBucket[]; max?: number }) {
  const { label } = useI18n();
  const top = max ?? Math.max(...data.map((d) => d.count), 1);
  return (
    <ul className="space-y-2">
      {data.map((d, i) => (
        <li key={d.name}>
          <div className="mb-0.5 flex items-center justify-between text-xs">
            <span className="text-ink-muted">{label(d.name)}</span>
            <span className="font-medium text-ink">{d.count}</span>
          </div>
          <div className="h-2 overflow-hidden rounded bg-surface-muted" aria-hidden="true">
            <div
              className="h-full rounded"
              style={{ width: `${(d.count / top) * 100}%`, backgroundColor: PALETTE[i % PALETTE.length] }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Donut chart for lifecycle distribution (SVG). Accepts {name,count} buckets. */
export function Donut({ data }: { data: AnalyticsBucket[] }) {
  const { label } = useI18n();
  // Known codes and seeded names get the Arabic label; anything else keeps its
  // own text (underscores become spaces so a raw code still reads as words).
  const displayName = (name: string) => {
    const translated = label(name);
    return translated === name ? name.replace(/_/g, ' ') : translated;
  };
  const total = data.reduce((s, d) => s + d.count, 0) || 1;
  const r = 40;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="flex items-center gap-4">
      {/* The adjacent list carries the values; the ring is decorative. */}
      <svg viewBox="0 0 100 100" className="h-32 w-32" aria-hidden="true" focusable="false">
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--ax-surface-muted, #f3f4f6)" strokeWidth="16" />
        {data.map((d, i) => {
          const frac = d.count / total;
          const dash = frac * c;
          const el = (
            <circle
              key={d.name}
              cx="50"
              cy="50"
              r={r}
              fill="none"
              stroke={PALETTE[i % PALETTE.length]}
              strokeWidth="16"
              strokeDasharray={`${dash} ${c - dash}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 50 50)"
            />
          );
          offset += dash;
          return el;
        })}
      </svg>
      <ul className="space-y-1 text-xs">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: PALETTE[i % PALETTE.length] }} />
            <span className="text-ink-muted">{displayName(d.name)}</span>
            <span className="ms-auto font-medium text-ink">{d.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
