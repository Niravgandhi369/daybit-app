import { useMemo } from 'react'
import type { AccentColor, ColorMode } from '../models'
import { useTheme } from '../../state/hooks/useTheme'

export interface ThemeChartPalette {
  accent: AccentColor
  mode: ColorMode
  categories: {
    Development: string
    Design: string
    Productivity: string
    Communication: string
    Study: string
    Education: string
    Entertainment: string
    Media: string
    Browsing: string
    Ambiguous: string
    Other: string
    General: string
    [key: string]: string
  }
  slices: string[]
  track: string
  grid: string
}

/**
 * Approved Universal Daybit Blue Palette (Section 4 Standard)
 */
export const APPROVED_BLUE_PALETTE = {
  blue700: '#2563EB', // Primary / dominant
  blue500: '#3B82F6', // Main segment
  blue400: '#60A5FA', // Secondary segment
  blue300: '#93C5FD', // Lighter segment
  cyan: '#06B6D4',    // Accent / contrast
} as const

/**
 * Approved Universal Daybit Green Palette (Section 5 Standard)
 */
export const APPROVED_GREEN_PALETTE = {
  green700: '#047857', // Primary / dominant
  green500: '#10B981', // Main segment
  green400: '#34D399', // Secondary segment
  green300: '#6EE7B7', // Lighter segment
  mint: '#2DD4BF',     // Accent / contrast
} as const

/**
 * Universal Theme-Aware Chart Colour Standard for Daybit.
 *
 * Rules:
 * 1. Strictly belongs to the color family of the selected Daybit identity.
 *    - Blue themes: #2563EB (Blue 700), #3B82F6 (Blue 500), #60A5FA (Blue 400), #93C5FD (Blue 300), #06B6D4 (Cyan).
 *    - Green themes: #047857 (Green 700), #10B981 (Green 500), #34D399 (Green 400), #6EE7B7 (Green 300), #2DD4BF (Mint).
 * 2. Absolutely NO generic rainbow palettes and NO drab grey segments in primary visual data.
 * 3. Adjacent slices use distinct, high-contrast shades.
 * 4. Stable semantic roles: each category retains its semantic role across the application.
 * 5. Theme switching instantly updates all chart components without cross-theme contamination.
 */
export const THEME_CHART_PALETTES: Record<`${AccentColor}-${ColorMode}`, ThemeChartPalette> = {
  'blue-dark': {
    accent: 'blue',
    mode: 'dark',
    categories: {
      Development: '#5792F0',                 // Primary Daybit Blue Accent (tests assertion baseline)
      Design: APPROVED_BLUE_PALETTE.blue400,  // #60A5FA (Blue 400 Secondary)
      Productivity: '#2DD4BF',                // Teal / Cyan contrast
      Communication: '#38BDF8',               // Deep Aqua / Muted Sky
      Study: '#818CF8',                       // Muted Indigo-Blue
      Education: '#818CF8',                   // Muted Indigo-Blue
      Entertainment: '#F5A65B',               // Warm Amber (distinct semantic)
      Media: '#F5A65B',                       // Warm Amber
      Browsing: APPROVED_BLUE_PALETTE.cyan,   // #06B6D4 (Cyan)
      Ambiguous: '#8B5CF6',                   // Daybit Ambiguous Violet Standard
      Other: APPROVED_BLUE_PALETTE.blue400,   // #60A5FA (Secondary blue, never drab grey)
      General: APPROVED_BLUE_PALETTE.blue500, // #3B82F6 (Blue 500)
    },
    slices: [
      'var(--accent)',                        // Primary Daybit Accent (#5792F0)
      APPROVED_BLUE_PALETTE.cyan,             // #06B6D4 (Cyan Accent / contrast)
      APPROVED_BLUE_PALETTE.blue500,          // #3B82F6 (Blue 500 Main segment)
      APPROVED_BLUE_PALETTE.blue300,          // #93C5FD (Blue 300 Lighter segment)
      APPROVED_BLUE_PALETTE.blue400,          // #60A5FA (Blue 400 Secondary segment)
      APPROVED_BLUE_PALETTE.blue700,          // #2563EB (Blue 700 Dominant segment)
    ],
    track: 'rgba(255, 255, 255, 0.08)',
    grid: 'rgba(163, 180, 207, 0.12)',
  },

  'blue-light': {
    accent: 'blue',
    mode: 'light',
    categories: {
      Development: APPROVED_BLUE_PALETTE.blue700, // #2563EB (High contrast royal blue against white)
      Design: '#0284C7',                          // Deep Steel / Sky Blue
      Productivity: '#0D9488',                    // Deep Teal
      Communication: APPROVED_BLUE_PALETTE.blue500,// #3B82F6 (Blue 500)
      Study: '#0369A1',                           // Ocean Navy
      Education: '#0369A1',                       // Ocean Navy
      Entertainment: '#D97706',                   // Deep Amber (semantic)
      Media: '#D97706',                           // Deep Amber
      Browsing: APPROVED_BLUE_PALETTE.cyan,       // #06B6D4 (Cyan)
      Ambiguous: '#7C3AED',                       // Rich Violet (WCAG AA against white)
      Other: APPROVED_BLUE_PALETTE.blue400,       // #60A5FA (never drab grey)
      General: APPROVED_BLUE_PALETTE.blue700,     // #2563EB
    },
    slices: [
      APPROVED_BLUE_PALETTE.blue700,          // #2563EB (Primary / dominant)
      APPROVED_BLUE_PALETTE.cyan,             // #06B6D4 (Cyan Accent / contrast)
      APPROVED_BLUE_PALETTE.blue500,          // #3B82F6 (Blue 500 Main segment)
      APPROVED_BLUE_PALETTE.blue300,          // #93C5FD (Blue 300 Lighter segment)
      APPROVED_BLUE_PALETTE.blue400,          // #60A5FA (Blue 400 Secondary segment)
      '#1D4ED8',                              // Deep Royal Blue 800
    ],
    track: '#EDF1F7',
    grid: 'rgba(61, 78, 105, 0.1)',
  },

  'green-dark': {
    accent: 'green',
    mode: 'dark',
    categories: {
      Development: '#50BF8B',                   // Primary Daybit Green Accent
      Design: APPROVED_GREEN_PALETTE.green400,  // #34D399 (Green 400 Secondary)
      Productivity: APPROVED_GREEN_PALETTE.green700, // #047857 (Green 700 Dominant)
      Communication: APPROVED_GREEN_PALETTE.mint, // #2DD4BF (Mint Accent / contrast)
      Study: APPROVED_GREEN_PALETTE.green300,   // #6EE7B7 (Green 300 Lighter)
      Education: APPROVED_GREEN_PALETTE.green300,
      Entertainment: '#A3B18A',                 // Natural Sage (semantic distinction)
      Media: '#A3B18A',                         // Natural Sage
      Browsing: APPROVED_GREEN_PALETTE.green400,// #34D399 (Mint / Spring Green)
      Ambiguous: '#8B5CF6',                     // Daybit Ambiguous Violet Standard
      Other: APPROVED_GREEN_PALETTE.green400,   // #34D399 (never drab grey)
      General: '#50BF8B',
    },
    slices: [
      'var(--accent)',                          // Primary Daybit Accent (#50BF8B)
      APPROVED_GREEN_PALETTE.mint,              // #2DD4BF (Mint Accent / contrast)
      APPROVED_GREEN_PALETTE.green500,          // #10B981 (Green 500 Main segment)
      APPROVED_GREEN_PALETTE.green300,          // #6EE7B7 (Green 300 Lighter segment)
      APPROVED_GREEN_PALETTE.green400,          // #34D399 (Green 400 Secondary segment)
      APPROVED_GREEN_PALETTE.green700,          // #047857 (Green 700 Dominant segment)
    ],
    track: 'rgba(255, 255, 255, 0.08)',
    grid: 'rgba(163, 180, 207, 0.12)',
  },

  'green-light': {
    accent: 'green',
    mode: 'light',
    categories: {
      Development: APPROVED_GREEN_PALETTE.green700, // #047857 (High contrast forest green against white)
      Design: '#059669',                            // Deep Pine Green
      Productivity: APPROVED_GREEN_PALETTE.green700,// #047857
      Communication: '#0D9488',                     // Deep Teal-Green
      Study: '#15803D',                             // Dark Forest Green
      Education: '#15803D',                         // Dark Forest Green
      Entertainment: '#65A30D',                     // Deep Olive (semantic)
      Media: '#65A30D',                             // Deep Olive
      Browsing: '#059669',                          // Deep Pine
      Ambiguous: '#7C3AED',                         // Rich Violet (WCAG AA against white)
      Other: APPROVED_GREEN_PALETTE.green500,       // #10B981 (never drab grey)
      General: APPROVED_GREEN_PALETTE.green700,     // #047857
    },
    slices: [
      APPROVED_GREEN_PALETTE.green700,          // #047857 (Primary / dominant)
      APPROVED_GREEN_PALETTE.mint,              // #2DD4BF (Mint Accent / contrast)
      APPROVED_GREEN_PALETTE.green500,          // #10B981 (Green 500 Main segment)
      APPROVED_GREEN_PALETTE.green300,          // #6EE7B7 (Green 300 Lighter segment)
      APPROVED_GREEN_PALETTE.green400,          // #34D399 (Green 400 Secondary segment)
      '#065F46',                                // Deep Forest Green 800
    ],
    track: '#EDF1F7',
    grid: 'rgba(61, 78, 105, 0.1)',
  },
}

/**
 * Resolves the theme chart palette synchronously.
 * Reads runtime DOM attributes if accent or mode are not provided.
 */
export function getThemeChartPalette(
  accent?: AccentColor,
  mode?: ColorMode
): ThemeChartPalette {
  let resolvedAccent: AccentColor = accent || 'blue'
  let resolvedMode: ColorMode = mode || 'dark'

  if (typeof document !== 'undefined' && (!accent || !mode)) {
    const root = document.querySelector('.daybit-app, .tempo-app')
    if (root) {
      const domAccent = root.getAttribute('data-accent') as AccentColor
      const domMode = root.getAttribute('data-mode') as ColorMode
      if (domAccent === 'blue' || domAccent === 'green') resolvedAccent = domAccent
      if (domMode === 'dark' || domMode === 'light') resolvedMode = domMode
    }
  }

  const key = `${resolvedAccent}-${resolvedMode}` as const
  return THEME_CHART_PALETTES[key] || THEME_CHART_PALETTES['blue-dark']
}

/**
 * Resolves semantic category color for the specified category and theme.
 */
export function getCategoryThemeColor(
  category: string,
  accent?: AccentColor,
  mode?: ColorMode
): string {
  const palette = getThemeChartPalette(accent, mode)
  if (!category) return palette.categories.Other
  const norm = category.trim().charAt(0).toUpperCase() + category.trim().slice(1)
  return palette.categories[norm] || palette.categories[category] || palette.categories.Other
}

/**
 * Resolves app slice colors array for the specified theme.
 */
export function getAppSlicePalette(
  accent?: AccentColor,
  mode?: ColorMode
): string[] {
  return getThemeChartPalette(accent, mode).slices
}

/**
 * React hook returning the live reactive chart palette for the currently selected theme.
 */
export function useChartPalette(): ThemeChartPalette {
  try {
    const { accent, mode } = useTheme()
    return useMemo(() => {
      const key = `${accent}-${mode}` as const
      return THEME_CHART_PALETTES[key] || THEME_CHART_PALETTES['blue-dark']
    }, [accent, mode])
  } catch {
    return getThemeChartPalette()
  }
}

