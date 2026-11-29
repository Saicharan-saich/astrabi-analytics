/** @type {import('tailwindcss').Config} */

// ── Brand colour system ────────────────────────────────────────────────
// The logo is blue + green, and index.css already declares azure (#4f80ff)
// as the single accent. Components, however, historically painted the accent
// with Tailwind's `violet` and `indigo` scales, so the UI mixed three accents
// (azure tokens, violet/indigo components, an unused teal `brand`).
//
// Rather than rewrite ~1,400 class names, `violet` and `indigo` are remapped
// to two harmonised blues from the logo: `violet-*` → azure (bright accent),
// `indigo-*` → royal (deeper partner for gradients). Existing gradients such
// as `from-violet-500 to-indigo-500` become a calm single-hue blue gloss.
// `brand-*` aliases azure for new code. White text on the 600 shades passes
// WCAG AA (≥5:1); 300/400 text on the dark surface stays ≥5.5:1.
const azure = {
  50: '#eef3ff',
  100: '#dbe6ff',
  200: '#bfd2ff',
  300: '#94b3ff',
  400: '#6d95ff',
  500: '#4f80ff',
  600: '#3565e8',
  700: '#2c55c8',
  800: '#2a479f',
  900: '#263f83',
  950: '#1a2650',
};

const royal = {
  50: '#eef2fc',
  100: '#dce4f9',
  200: '#bccbf3',
  300: '#8fa8ea',
  400: '#6d8ae6',
  500: '#4f6fdc',
  600: '#3d58c4',
  700: '#3247a0',
  800: '#2c3c80',
  900: '#273466',
  950: '#192142',
};

// ── Studio (2026-11) ──────────────────────────────────────────────────
// Warm paper, ink text, one coral accent. The same remapping trick as above,
// one step further: every accent scale (violet, indigo) becomes clay, the cool
// greys (slate, gray) become warm stone, purple becomes plum, and the blues
// (blue, sky, cyan) become one ink blue. ~3,600 class names follow without
// being rewritten. White text on clay-600 and ink-600 passes WCAG AA.
const clay = {
  50: '#fdf3ee', 100: '#fbe4d9', 200: '#f6c7b2', 300: '#eea283', 400: '#e57b55',
  500: '#d9542f', 600: '#c2461f', 700: '#a13a19', 800: '#82301a', 900: '#6a2918', 950: '#3a140a',
};
const terracotta = {
  50: '#fbf0ec', 100: '#f6dcd2', 200: '#ecbaa7', 300: '#de9376', 400: '#cf6d4b',
  500: '#bb5233', 600: '#a44327', 700: '#873722', 800: '#6d2e1f', 900: '#58271b', 950: '#30130c',
};
const stone = {
  50: '#faf7f2', 100: '#f3eee5', 200: '#e6dccb', 300: '#d2c4ad', 400: '#a89b86',
  500: '#8a7d69', 600: '#6b6052', 700: '#52493e', 800: '#3a332b', 850: '#2a241e', 900: '#201c17', 950: '#171411',
};
const plum = {
  50: '#f9f1f5', 100: '#f1dfe8', 200: '#e3bfd1', 300: '#cf96b3', 400: '#b56d92',
  500: '#9c5579', 600: '#8c4a6b', 700: '#733c58', 800: '#5e3349', 900: '#4e2c3e', 950: '#2c1621',
};
const ink = {
  50: '#eff4f9', 100: '#dce7f1', 200: '#b9cfe3', 300: '#8fb0d0', 400: '#5f8bb6',
  500: '#3f6e9e', 600: '#2f5d8a', 700: '#264c72', 800: '#1f3d5c', 900: '#1a324b', 950: '#10202f',
};

export default {
  // Scan every source file so all utility classes used in JSX are compiled into
  // the bundle (replacing the runtime cdn.tailwindcss.com JIT).
  content: [
    './index.html',
    './index.tsx',
    './App.tsx',
    './components/**/*.{ts,tsx}',
    './services/**/*.{ts,tsx}',
    './store/**/*.{ts,tsx}',
    './hooks/**/*.{ts,tsx}',
  ],
  // `dark:` variants follow the app's own theme toggle. ThemeProvider puts
  // `dark` or `light` on <html>; with the old 'media' default, ~1,000 `dark:`
  // classes across 26 components followed the OS setting instead, so an app
  // set to dark on a light-mode OS rendered light-mode text on dark surfaces.
  darkMode: 'class',
  theme: {
    extend: {
      // The app shell uses Tailwind's `font-sans`; without this it fell back
      // to the OS font (Segoe UI / DejaVu) while the login page used Manrope.
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        // Studio: headlines and big figures are set in a serif.
        display: ['Fraunces', 'Georgia', 'Cambria', 'serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        brand: clay,
        violet: clay,
        indigo: terracotta,
        purple: plum,
        slate: stone,
        gray: stone,
        blue: ink,
        sky: ink,
        cyan: ink,
        // Kept for anything that still means the old logo blues.
        azure,
        royal,
      },
    },
  },
  // A few components build class names dynamically (e.g. `bg-${color}-500/15` in
  // AlertRuleWizard/DataCleaningPanel). The build-time scanner can't see those,
  // so safelist the exact color set and shades/opacities they use.
  safelist: [
    {
      pattern: /(bg|text|border)-(red|amber|blue|indigo|purple|teal|orange|cyan)-(50|300|500|600|700)/,
    },
    {
      pattern: /(bg|text|border)-(red|amber|blue|indigo|purple|teal|orange|cyan)-(500)\/(15|30)/,
    },
    {
      pattern: /bg-(red|amber|blue|indigo|purple|teal|orange|cyan)-50\/50/,
    },
  ],
};
