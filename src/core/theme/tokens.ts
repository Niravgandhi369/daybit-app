/**
 * Daybit Design System Tokens & Foundations (Stage A)
 *
 * Reusable design tokens for typography, elevation, spacing, cards,
 * and theme colors across desktop and web environments.
 *
 * Strict Rule: Preserves core Daybit brand identity:
 * - Obsidian Dark background (#151b2b)
 * - Card surface (#222d42)
 * - Ocean Blue accent (#5792f0)
 * - Emerald Green accent (#50bf8b)
 * - Monochromatic chart palette philosophy
 */

export const DAYBIT_BRAND_COLORS = {
  obsidian: '#151b2b',
  cardDark: '#222d42',
  sidebarDark: '#192236',
  accentBlue: '#5792f0',
  accentGreen: '#50bf8b',
  positive: '#62c99a',
  bgLight: '#f3f6fc',
  cardLight: '#ffffff',
  textDark: '#f4f7fc',
  textLight: '#182033',
  mutedDark: '#93a0b7',
  mutedLight: '#5e6c84', // Remediated for WCAG AA >= 4.5:1
  borderDark: 'rgba(163, 180, 207, 0.12)',
  borderLight: 'rgba(44, 61, 89, 0.16)', // Remediated for enhanced boundary contrast
} as const

/**
 * 6-step Semantic Typography Scale in DM Sans
 */
export const TYPOGRAPHY_SCALE = {
  display: {
    className: 'text-3xl sm:text-4xl font-bold tracking-tight',
    fontSize: { mobile: '1.875rem', desktop: '2.25rem' },
    lineHeight: { mobile: '2.25rem', desktop: '2.5rem' },
    fontWeight: 700,
  },
  h1: {
    className: 'text-2xl sm:text-3xl font-bold tracking-tight',
    fontSize: { mobile: '1.5rem', desktop: '1.875rem' },
    lineHeight: { mobile: '2rem', desktop: '2.25rem' },
    fontWeight: 700,
  },
  h2: {
    className: 'text-xl sm:text-2xl font-bold tracking-tight',
    fontSize: { mobile: '1.25rem', desktop: '1.5rem' },
    lineHeight: { mobile: '1.75rem', desktop: '2rem' },
    fontWeight: 700,
  },
  h3: {
    className: 'text-base sm:text-lg font-semibold',
    fontSize: { mobile: '1rem', desktop: '1.125rem' },
    lineHeight: { mobile: '1.5rem', desktop: '1.75rem' },
    fontWeight: 600,
  },
  body: {
    className: 'text-sm font-normal text-[var(--text)]',
    fontSize: '0.875rem',
    lineHeight: '1.375rem',
    fontWeight: 400,
  },
  caption: {
    className: 'text-xs font-medium text-[var(--muted)]',
    fontSize: '0.75rem',
    lineHeight: '1rem',
    fontWeight: 500,
  },
  micro: {
    className: 'text-[11px] font-semibold tracking-wider uppercase text-[var(--muted)]',
    fontSize: '0.6875rem',
    lineHeight: '0.875rem',
    fontWeight: 600,
    letterSpacing: '0.06em',
  },
} as const

/**
 * 3-Tier Elevation System
 */
export const ELEVATION_TOKENS = {
  flat: {
    className: 'elevation-flat',
    shadow: 'none',
    border: '1px solid var(--border)',
    description: 'Embedded tiles, inner lists, and inset panels',
  },
  raised: {
    className: 'elevation-raised',
    shadow: '0 8px 24px rgba(4, 12, 28, 0.08)',
    border: '1px solid var(--border)',
    description: 'Standard KPI and overview cards',
  },
  overlay: {
    className: 'elevation-overlay',
    shadow: '0 20px 48px rgba(0, 0, 0, 0.28)',
    border: '1px solid color-mix(in srgb, var(--accent) 18%, var(--border))',
    description: 'Tooltips, popovers, dropdowns, and modal dialogs',
  },
} as const

/**
 * Responsive Card Padding Tokens
 */
export const CARD_SPACING_TOKENS = {
  adaptiveCard: {
    className: 'card-padding-adaptive',
    mobile: '0.875rem', // p-3.5 (14px)
    tablet: '1.25rem',  // p-5 (20px)
    desktop: '1.5rem',  // p-6 (24px)
  },
  compact: {
    className: 'p-3 sm:p-4',
    padding: '0.75rem sm:1rem',
  },
} as const

/**
 * Tabular Numeric Standard
 * Applied selectively to timers, counts, durations, percentages, and table numbers.
 */
export const NUMERIC_TOKENS = {
  tabular: 'tabular-nums',
  style: { fontVariantNumeric: 'tabular-nums' } as const,
} as const

export const DESIGN_TOKENS = {
  brand: DAYBIT_BRAND_COLORS,
  typography: TYPOGRAPHY_SCALE,
  elevation: ELEVATION_TOKENS,
  spacing: CARD_SPACING_TOKENS,
  numeric: NUMERIC_TOKENS,
} as const

export default DESIGN_TOKENS
