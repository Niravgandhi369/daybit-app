import React from 'react'
import { Sparkles } from 'lucide-react'

export function PageIntro({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string
  title: string
  description: string
  action?: React.ReactNode
}) {
  return (
    <section className="mb-6 sm:mb-7 flex flex-col justify-between gap-3 sm:gap-4 md:flex-row md:items-end">
      <div>
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
          <Sparkles className="size-3.5" /> {eyebrow}
        </div>
        <h1 className="text-2xl font-bold tracking-[-0.04em] text-[var(--text)] sm:text-[30px]">{title}</h1>
        <p className="mt-2 max-w-2xl text-xs sm:text-sm leading-5 sm:leading-6 text-[var(--muted)]">{description}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </section>
  )
}

