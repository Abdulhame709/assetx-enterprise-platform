import type { Config } from 'tailwindcss';

/**
 * AssetX Design System → Tailwind theme mapping.
 * Tokens (colors, fonts, spacing) live in globals.css as CSS custom properties;
 * Tailwind resolves them via rgb()/var() so dark mode & theming stay token-driven.
 */
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: 'rgb(var(--ax-primary) / <alpha-value>)',
          hover: 'rgb(var(--ax-primary-hover) / <alpha-value>)',
          soft: 'rgb(var(--ax-primary-soft) / <alpha-value>)',
          fg: 'rgb(var(--ax-primary-fg) / <alpha-value>)',
        },
        surface: {
          DEFAULT: 'rgb(var(--ax-surface) / <alpha-value>)',
          raised: 'rgb(var(--ax-surface-raised) / <alpha-value>)',
          overlay: 'rgb(var(--ax-surface-overlay) / <alpha-value>)',
          muted: 'rgb(var(--ax-surface-muted) / <alpha-value>)',
        },
        ink: {
          DEFAULT: 'rgb(var(--ax-ink) / <alpha-value>)',
          muted: 'rgb(var(--ax-ink-muted) / <alpha-value>)',
          faint: 'rgb(var(--ax-ink-faint) / <alpha-value>)',
        },
        line: {
          DEFAULT: 'rgb(var(--ax-line) / <alpha-value>)',
          subtle: 'rgb(var(--ax-line-subtle) / <alpha-value>)',
        },
        accent: {
          dark: 'rgb(var(--ax-accent-dark) / <alpha-value>)',
        },
        sidebar: {
          DEFAULT: 'rgb(var(--ax-sidebar) / <alpha-value>)',
          ink: 'rgb(var(--ax-sidebar-ink) / <alpha-value>)',
          muted: 'rgb(var(--ax-sidebar-muted) / <alpha-value>)',
          line: 'rgb(var(--ax-sidebar-line) / <alpha-value>)',
          hover: 'rgb(var(--ax-sidebar-hover) / <alpha-value>)',
        },
        // 10% keeps `<tone>` text AA on the tinted chip in every theme.
        success: {
          DEFAULT: 'rgb(var(--ax-success) / <alpha-value>)',
          soft: 'rgb(var(--ax-success) / 0.1)',
        },
        warning: {
          DEFAULT: 'rgb(var(--ax-warning) / <alpha-value>)',
          soft: 'rgb(var(--ax-warning) / 0.1)',
        },
        danger: {
          DEFAULT: 'rgb(var(--ax-danger) / <alpha-value>)',
          soft: 'rgb(var(--ax-danger) / 0.1)',
        },
        info: {
          DEFAULT: 'rgb(var(--ax-info) / <alpha-value>)',
          soft: 'rgb(var(--ax-info) / 0.1)',
        },
      },
      fontFamily: {
        sans: ['var(--ax-font-sans)'],
        display: ['var(--ax-font-display)'],
        mono: ['var(--ax-font-mono)'],
      },
      spacing: {
        1: '4px',
        2: '8px',
        3: '12px',
        4: '16px',
        6: '24px',
        8: '32px',
        12: '48px',
        16: '64px',
      },
      borderRadius: {
        DEFAULT: 'var(--ax-radius)',
        lg: 'var(--ax-radius-lg)',
        xl: 'var(--ax-radius-xl)',
        '2xl': 'var(--ax-radius-2xl)',
        button: 'var(--ax-radius-button)',
        pill: 'var(--ax-radius-pill)',
      },
      boxShadow: {
        card: 'var(--ax-shadow-card)',
        'card-hover': 'var(--ax-shadow-card-hover)',
        pop: 'var(--ax-shadow-pop)',
        button: 'var(--ax-shadow-button)',
      },
    },
  },
  plugins: [],
};

export default config;
