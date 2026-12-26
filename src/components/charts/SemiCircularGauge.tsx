import { memo } from 'react'
import { TrendingDown, TrendingUp } from 'lucide-react'

export interface SemiCircularGaugeProps {
  score?: number
  baseline?: number
}

export const SemiCircularGauge = memo(function SemiCircularGauge({
  score = 76,
  baseline = 70,
}: SemiCircularGaugeProps) {
  const safeScore = typeof score === 'number' && !isNaN(score) ? score : 0
  const arcLength = 289.03
  const clampedScore = Math.min(Math.max(safeScore, 0), 100)
  const offset = arcLength * (1 - clampedScore / 100)

  const diff = safeScore - baseline
  const hasData = safeScore > 0

  return (
    <div className="relative flex flex-col items-center">
      <svg
        viewBox="0 0 240 140"
        className="w-full max-w-[240px] overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="personalBenchmarkGradient" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.85} />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity={1} />
          </linearGradient>
        </defs>

        {/* Background track arc */}
        <path
          d="M 28 115 A 92 92 0 0 1 212 115"
          fill="none"
          stroke="var(--track)"
          strokeWidth="13"
          strokeLinecap="round"
        />

        {/* Value progress arc */}
        <path
          d="M 28 115 A 92 92 0 0 1 212 115"
          fill="none"
          stroke="url(#personalBenchmarkGradient)"
          strokeWidth="13"
          strokeLinecap="round"
          strokeDasharray={arcLength}
          strokeDashoffset={offset}
          className="transition-all duration-700 ease-out motion-reduce:transition-none"
        />

        {/* Scale tick numbers */}
        <text x="28" y="134" textAnchor="middle" fill="var(--muted)" fontSize="10" fontWeight="600">
          0
        </text>
        <text x="120" y="14" textAnchor="middle" fill="var(--muted)" fontSize="10" fontWeight="600">
          50
        </text>
        <text x="212" y="134" textAnchor="middle" fill="var(--muted)" fontSize="10" fontWeight="600">
          100
        </text>
      </svg>

      {/* Centered Score inside the semi-circle */}
      <div className="absolute top-[48px] flex flex-col items-center text-center">
        <div className="flex items-baseline gap-1">
          <span className="text-4xl font-extrabold tracking-tight text-[var(--text)] tabular-nums">{safeScore}</span>
          <span className="text-xs font-semibold text-[var(--muted)]">/ 100</span>
        </div>
        {!hasData ? (
          <div className="mt-1 flex items-center gap-1 rounded-full bg-[var(--track)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted)]">
            No activity
          </div>
        ) : diff > 0 ? (
          <div className="mt-1 flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--positive)_14%,transparent)] px-2 py-0.5 text-[10px] font-bold text-[var(--positive)]">
            <TrendingUp className="size-3" />
            +{diff}% vs baseline
          </div>
        ) : diff < 0 ? (
          <div className="mt-1 flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--muted)_14%,transparent)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted)]">
            <TrendingDown className="size-3" />
            {diff}% vs baseline
          </div>
        ) : (
          <div className="mt-1 flex items-center gap-1 rounded-full bg-[var(--track)] px-2 py-0.5 text-[10px] font-medium text-[var(--muted)]">
            At baseline
          </div>
        )}
      </div>
    </div>
  )
})
