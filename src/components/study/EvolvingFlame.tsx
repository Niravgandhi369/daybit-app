import React, { useId } from 'react'

export interface EvolvingFlameProps {
  stage?: number
  streak?: number
  size?: 'sm' | 'md' | 'lg' | 'xl'
  className?: string
  showAriaLabel?: boolean
}

const SIZE_MAP = {
  sm: { px: 18, stroke: 2 },
  md: { px: 24, stroke: 2 },
  lg: { px: 32, stroke: 2.25 },
  xl: { px: 44, stroke: 2.5 },
}

/**
 * EvolvingFlame Component
 *
 * Implements 6 visual evolution stages for Daybit Study Streaks:
 * - Stage 0: Resting Ember (0 days) - subtle neutral outline
 * - Stage 1: Warm Spark (1 day) - soft amber glow
 * - Stage 2: Ignited Flame (2 days) - vibrant dual-tone gold & amber
 * - Stage 3: Rising Blaze (4 days) - layered fiery orange with glowing core
 * - Stage 4: Radiant Fire (8 days) - crimson-orange with sparkling ember
 * - Stage 5: Blazing Inferno (16 days) - multi-tier ruby to gold corona
 * - Stage 6: Celestial Phoenix (32+ days) - legendary celestial flame with astral corona & aura
 *
 * Fully respects `prefers-reduced-motion: reduce`.
 * High contrast verified across Blue Dark, Blue Light, Green Dark, Green Light.
 */
export const EvolvingFlame: React.FC<EvolvingFlameProps> = ({
  stage = 0,
  streak = 0,
  size = 'sm',
  className = '',
  showAriaLabel = true,
}) => {
  const safeStage = Math.min(6, Math.max(0, Math.floor(stage)))
  const { px, stroke } = SIZE_MAP[size] || SIZE_MAP.sm
  const uid = useId().replace(/:/g, '')

  const isReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  const ariaLabel = `Study streak: ${streak} ${
    streak === 1 ? 'day' : 'days'
  }, Flame evolution Stage ${safeStage}`

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 relative ${className}`}
      style={{ width: px, height: px }}
      role={showAriaLabel ? 'img' : undefined}
      aria-label={showAriaLabel ? ariaLabel : undefined}
    >
      <svg
        width={px}
        height={px}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`transition-all duration-300 ${
          !isReducedMotion && safeStage > 0 ? 'hover:scale-110' : ''
        }`}
      >
        <defs>
          {/* Stage 1 Gradient: Warm Spark */}
          <linearGradient id={`grad1-${uid}`} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FDE68A" />
            <stop offset="60%" stopColor="#F59E0B" />
            <stop offset="100%" stopColor="#D97706" />
          </linearGradient>

          {/* Stage 2 Gradient: Ignited Flame */}
          <linearGradient id={`grad2-${uid}`} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="45%" stopColor="#FBBF24" />
            <stop offset="100%" stopColor="#EA580C" />
          </linearGradient>

          {/* Stage 3 Gradient: Rising Blaze */}
          <linearGradient id={`grad3-${uid}`} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFBEB" />
            <stop offset="35%" stopColor="#F97316" />
            <stop offset="100%" stopColor="#DC2626" />
          </linearGradient>

          {/* Stage 4 Gradient: Radiant Fire */}
          <linearGradient id={`grad4-${uid}`} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="40%" stopColor="#EA580C" />
            <stop offset="100%" stopColor="#991B1B" />
          </linearGradient>

          {/* Stage 5 Gradient: Blazing Inferno */}
          <linearGradient id={`grad5-${uid}`} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="25%" stopColor="#FDE047" />
            <stop offset="65%" stopColor="#EF4444" />
            <stop offset="100%" stopColor="#881337" />
          </linearGradient>

          {/* Stage 6 Gradient: Celestial Phoenix */}
          <linearGradient id={`grad6-${uid}`} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="20%" stopColor="#67E8F9" />
            <stop offset="50%" stopColor="#FBBF24" />
            <stop offset="80%" stopColor="#F43F5E" />
            <stop offset="100%" stopColor="#7E22CE" />
          </linearGradient>

          {/* Glow Filters */}
          <filter id={`glow-sm-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="0" stdDeviation="1.5" floodColor="#F59E0B" floodOpacity="0.45" />
          </filter>
          <filter id={`glow-md-${uid}`} x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="0" stdDeviation="2.5" floodColor="#EA580C" floodOpacity="0.6" />
          </filter>
          <filter id={`glow-lg-${uid}`} x="-40%" y="-40%" width="180%" height="180%">
            <feDropShadow dx="0" dy="0" stdDeviation="3.5" floodColor="#EF4444" floodOpacity="0.75" />
          </filter>
          <filter id={`glow-celestial-${uid}`} x="-50%" y="-50%" width="200%" height="200%">
            <feDropShadow dx="0" dy="0" stdDeviation="3" floodColor="#38BDF8" floodOpacity="0.6" />
            <feDropShadow dx="0" dy="0" stdDeviation="4.5" floodColor="#F43F5E" floodOpacity="0.7" />
          </filter>
        </defs>

        {/* --- STAGE 0: Resting Ember (0 days) --- */}
        {safeStage === 0 && (
          <path
            d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-[var(--muted)] opacity-50"
          />
        )}

        {/* --- STAGE 1: Spark (1 day) --- */}
        {safeStage === 1 && (
          <g filter={`url(#glow-sm-${uid})`}>
            <path
              d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
              fill={`url(#grad1-${uid})`}
              stroke="#D97706"
              strokeWidth={stroke * 0.75}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        )}

        {/* --- STAGE 2: Ignited (2-3 days) --- */}
        {safeStage === 2 && (
          <g filter={`url(#glow-sm-${uid})`}>
            {/* Outer flame */}
            <path
              d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
              fill={`url(#grad2-${uid})`}
              stroke="#B45309"
              strokeWidth={stroke * 0.75}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Core droplet */}
            <path
              d="M12 18.5a1.8 1.8 0 0 0 1.8-1.8c0-.7-.3-1.1-.6-1.6-.4-.7-.2-1.3.6-2 .2.8.7 1.6 1.4 2.1.7.5 1 1.1 1 1.8a3.2 3.2 0 1 1-6.4 0c0-.4.1-.7.3-1 .8.9 1.3 1.5 1.3 1.5z"
              fill="#FEF08A"
              opacity="0.85"
            />
          </g>
        )}

        {/* --- STAGE 3: Blaze (4-7 days) --- */}
        {safeStage === 3 && (
          <g filter={`url(#glow-md-${uid})`}>
            {/* Back aura flame */}
            <path
              d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
              fill={`url(#grad3-${uid})`}
              stroke="#991B1B"
              strokeWidth={stroke * 0.85}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Inner hot core */}
            <path
              d="M12 18.5a1.8 1.8 0 0 0 1.8-1.8c0-.7-.3-1.1-.6-1.6-.4-.7-.2-1.3.6-2 .2.8.7 1.6 1.4 2.1.7.5 1 1.1 1 1.8a3.2 3.2 0 1 1-6.4 0c0-.4.1-.7.3-1 .8.9 1.3 1.5 1.3 1.5z"
              fill="#FEF08A"
              opacity="0.95"
            />
          </g>
        )}

        {/* --- STAGE 4: Radiant (8-15 days) --- */}
        {safeStage === 4 && (
          <g filter={`url(#glow-md-${uid})`}>
            {/* Outer flame */}
            <path
              d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
              fill={`url(#grad4-${uid})`}
              stroke="#7F1D1D"
              strokeWidth={stroke * 0.9}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Inner radiant core */}
            <path
              d="M12 18.5a1.8 1.8 0 0 0 1.8-1.8c0-.7-.3-1.1-.6-1.6-.4-.7-.2-1.3.6-2 .2.8.7 1.6 1.4 2.1.7.5 1 1.1 1 1.8a3.2 3.2 0 1 1-6.4 0c0-.4.1-.7.3-1 .8.9 1.3 1.5 1.3 1.5z"
              fill="#FFFFFF"
              opacity="0.95"
            />
            {/* Micro Ember Spark */}
            <circle cx="16" cy="6" r="1.2" fill="#FDE047" className={!isReducedMotion ? 'animate-pulse' : ''} />
          </g>
        )}

        {/* --- STAGE 5: Inferno (16-31 days) --- */}
        {safeStage === 5 && (
          <g filter={`url(#glow-lg-${uid})`}>
            {/* Base halo corona */}
            <path
              d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
              fill={`url(#grad5-${uid})`}
              stroke="#881337"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Intense core */}
            <path
              d="M12 18.2a1.8 1.8 0 0 0 1.8-1.8c0-.7-.3-1.1-.6-1.6-.4-.7-.2-1.3.6-2 .2.8.7 1.6 1.4 2.1.7.5 1 1.1 1 1.8a3.2 3.2 0 1 1-6.4 0c0-.4.1-.7.3-1 .8.9 1.3 1.5 1.3 1.5z"
              fill="#FFFFFF"
            />
            {/* Dual sparkling embers */}
            <circle cx="16.5" cy="5.5" r="1.3" fill="#FEF08A" className={!isReducedMotion ? 'animate-pulse' : ''} />
            <circle cx="6.5" cy="8" r="0.9" fill="#FBBF24" />
          </g>
        )}

        {/* --- STAGE 6: Celestial Phoenix (32+ days) --- */}
        {safeStage >= 6 && (
          <g filter={`url(#glow-celestial-${uid})`}>
            {/* Celestial Radiant Crown Halo */}
            <circle cx="12" cy="12" r="9.5" stroke="#38BDF8" strokeWidth="0.75" strokeDasharray="2 2" opacity="0.65" />
            {/* Legendary Body Flame */}
            <path
              d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"
              fill={`url(#grad6-${uid})`}
              stroke="#4C1D95"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Incandescent white-hot core */}
            <path
              d="M12 18a1.8 1.8 0 0 0 1.8-1.8c0-.7-.3-1.1-.6-1.6-.4-.7-.2-1.3.6-2 .2.8.7 1.6 1.4 2.1.7.5 1 1.1 1 1.8a3.2 3.2 0 1 1-6.4 0c0-.4.1-.7.3-1 .8.9 1.3 1.5 1.3 1.5z"
              fill="#FFFFFF"
            />
            {/* Triple celestial star embers */}
            <circle cx="17" cy="4.5" r="1.4" fill="#38BDF8" className={!isReducedMotion ? 'animate-pulse' : ''} />
            <circle cx="6" cy="7.5" r="1.1" fill="#FEF08A" />
            <circle cx="18.5" cy="11.5" r="0.9" fill="#F43F5E" />
          </g>
        )}
      </svg>
    </span>
  )
}

