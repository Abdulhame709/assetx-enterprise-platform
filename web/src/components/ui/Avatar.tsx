import { cn } from '@/lib/cn';

const SIZES = { sm: 'h-7 w-7 text-[11px]', md: 'h-9 w-9 text-xs', lg: 'h-12 w-12 text-base' };

// Warm, readable background pairs drawn from the design palette.
// `text-surface` resolves to a light ink on light themes and a dark ink on dark
// themes, so the same tone stays AA in all four palettes.
const TONES = ['bg-brand text-brand-fg', 'bg-accent-dark text-surface', 'bg-success text-surface', 'bg-info text-surface', 'bg-warning text-surface', 'bg-danger text-surface'];

/** Up to two initials: first letters of the first two words (works for Arabic and Latin). */
export function initialsOf(name: string | undefined | null): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  return words.slice(0, 2).map((word) => Array.from(word)[0]).join('').toLocaleUpperCase('en');
}

function toneFor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return TONES[hash % TONES.length];
}

/** Avatar — image or deterministic initials chip. Decorative unless `title` is given. */
export function Avatar({ name, src, size = 'md', className }: { name?: string | null; src?: string | null; size?: keyof typeof SIZES; className?: string }) {
  const base = cn('inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold ring-2 ring-surface', SIZES[size], className);
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" className={cn(base, 'object-cover')} />;
  }
  return (
    <span className={cn(base, toneFor(name ?? ''))} aria-hidden>
      {initialsOf(name)}
    </span>
  );
}
