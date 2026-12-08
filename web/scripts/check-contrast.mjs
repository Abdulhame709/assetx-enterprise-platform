#!/usr/bin/env node
/**
 * WCAG AA contrast gate for the design-system tokens.
 *
 * Reads the palette from `src/app/globals.css`, resolves every theme
 * (`:root`, `.dark`, and each `[data-theme=...]` override) and checks the
 * foreground/background pairs the UI actually uses. It also checks the
 * `bg-<tone>/10` badge background, which is the token blended over the
 * surface at 10% alpha.
 *
 * Usage: `npm run a11y:contrast` (exits non-zero on any failure).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const cssPath = join(here, '..', 'src', 'app', 'globals.css');
const css = readFileSync(cssPath, 'utf8');

const MIN_NORMAL_TEXT = 4.5;

/** Extract `--ax-*: r g b` declarations from one CSS rule block. */
function readBlock(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!match) throw new Error(`contrast-gate: could not find block ${selector}`);
  const tokens = {};
  for (const line of match[1].matchAll(/--ax-([a-z0-9-]+):\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})/g)) {
    tokens[line[1]] = [Number(line[2]), Number(line[3]), Number(line[4])];
  }
  return tokens;
}

const base = readBlock(':root');
const themes = {
  enterprise: { ...base },
  'enterprise-dark': { ...base, ...readBlock('.dark') },
  midnight: { ...base, ...readBlock("[data-theme='midnight']") },
  emerald: { ...base, ...readBlock("[data-theme='emerald']") },
  graphite: { ...base, ...readBlock("[data-theme='graphite']") },
};

function channel(value) {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(fg, bg) {
  const [light, dark] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** Token colour rendered at `alpha` over `bg`. */
function blend(fg, bg, alpha) {
  return fg.map((value, index) => Math.round(value * alpha + bg[index] * (1 - alpha)));
}

const check = (theme, label, fg, bg) => ({
  theme,
  label,
  ratio: Number(contrast(fg, bg).toFixed(2)),
});

const failures = [];
const results = [];
let checked = 0;

for (const [themeName, tokens] of Object.entries(themes)) {
  const required = [
    'surface',
    'surface-raised',
    'surface-muted',
    'ink',
    'ink-muted',
    'ink-faint',
    'primary',
    'primary-fg',
    'primary-soft',
    'success',
    'warning',
    'danger',
    'info',
    'sidebar',
    'sidebar-ink',
    'sidebar-muted',
  ];
  const missing = required.filter((token) => !tokens[token]);
  if (missing.length) {
    failures.push(`${themeName}: missing tokens ${missing.join(', ')}`);
    continue;
  }

  const surfaces = ['surface', 'surface-raised', 'surface-muted'];
  const textTokens = ['ink', 'ink-muted', 'ink-faint', 'primary', 'success', 'warning', 'danger', 'info'];
  const pairs = [];
  for (const text of textTokens) {
    for (const surface of surfaces) pairs.push([`${text} on ${surface}`, tokens[text], tokens[surface]]);
  }
  pairs.push(['primary-fg on primary', tokens['primary-fg'], tokens.primary]);
  pairs.push(['primary on primary-soft', tokens.primary, tokens['primary-soft']]);
  pairs.push(['sidebar-ink on sidebar', tokens['sidebar-ink'], tokens.sidebar]);
  pairs.push(['sidebar-muted on sidebar', tokens['sidebar-muted'], tokens.sidebar]);
  for (const tone of ['primary', 'success', 'warning', 'danger', 'info']) {
    // `.soft` chips are the tone at 10% over the page/card surface.
    for (const surface of surfaces) {
      const tint = blend(tokens[tone], tokens[surface], 0.1);
      pairs.push([`${tone} on ${tone}/10 over ${surface}`, tokens[tone], tint]);
    }
    // Solid tone fills (danger button, avatar, solid badge) use `text-surface`.
    pairs.push([`surface on ${tone}`, tokens.surface, tokens[tone]]);
  }

  for (const [label, fg, bg] of pairs) {
    checked += 1;
    const result = check(themeName, label, fg, bg);
    results.push(result);
    if (result.ratio < MIN_NORMAL_TEXT) failures.push(`${themeName}: ${label} = ${result.ratio} < ${MIN_NORMAL_TEXT}`);
  }
}

const probeThemes = ['enterprise', 'enterprise-dark', 'midnight', 'emerald', 'graphite'];
for (const name of probeThemes) {
  const theme = results.filter((item) => item.theme === name);
  if (theme.length === 0) continue;
  const worst = theme.reduce((min, item) => (item.ratio < min.ratio ? item : min));
  console.log(`${name.padEnd(16)} worst ${worst.ratio.toFixed(2)}:1 (${worst.label})`);
}

if (failures.length > 0) {
  console.error(`\ncontrast-gate: ${failures.length} of ${checked} pairs below WCAG AA ${MIN_NORMAL_TEXT}:1`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(`\ncontrast-gate: ${checked} pairs across ${Object.keys(themes).length} themes meet WCAG AA`);
