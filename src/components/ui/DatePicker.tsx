import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import type { Period } from '../../core/models'
import { addDays, dateToISO, startOfWeek } from '../../core/utils/date'

export function DatePicker({
  value,
  period,
  onChange,
}: {
  value: Date
  period: Period
  onChange: (date: Date) => void
}) {
  const [open, setOpen] = useState(false)
  const [viewMonth, setViewMonth] = useState(new Date(value.getFullYear(), value.getMonth(), 1))
  const containerRef = useRef<HTMLDivElement>(null)
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  useEffect(() => {
    setViewMonth(new Date(value.getFullYear(), value.getMonth(), 1))
  }, [value])

  useEffect(() => {
    function closeOnOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false)
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [])

  const monthStart = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1)
  const gridStart = addDays(monthStart, -monthStart.getDay())
  const days = Array.from({ length: 42 }, (_, index) => addDays(gridStart, index))
  const nextMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1)
  const canGoNext = nextMonth <= new Date(today.getFullYear(), today.getMonth(), 1)

  const label =
    period === 'Daily'
      ? value.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
      : `Week of ${startOfWeek(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`

  function chooseDate(date: Date) {
    if (date > today) return
    onChange(new Date(date))
    setOpen(false)
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex h-10 items-center gap-2 rounded-xl border bg-[var(--card)] px-3 text-xs font-semibold text-[var(--text)] shadow-sm transition hover:-translate-y-px hover:shadow-md ${
          open ? 'border-[var(--accent)]' : 'border-[var(--border)]'
        }`}
      >
        <CalendarDays className="size-4 text-[var(--accent)] shrink-0" />
        <span className="min-w-0 max-w-[130px] sm:max-w-none truncate text-left">{label}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Choose date"
          className="absolute right-0 top-12 z-50 w-[min(300px,calc(100vw-32px))] max-w-[calc(100vw-32px)] rounded-2xl border border-[var(--border)] bg-[var(--card)] p-3.5 sm:p-4 shadow-2xl"
        >
          <div className="mb-4 flex items-center justify-between">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1))}
              className="grid size-8 place-items-center rounded-lg text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--text)]"
            >
              <ChevronLeft className="size-4" />
            </button>
            <div className="text-sm font-bold text-[var(--text)]">
              {viewMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
            </div>
            <button
              type="button"
              aria-label="Next month"
              disabled={!canGoNext}
              onClick={() => setViewMonth(nextMonth)}
              className="grid size-8 place-items-center rounded-lg text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-25"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="mb-1 grid grid-cols-7">
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => (
              <div key={day} className="py-1.5 text-center text-[10px] font-bold uppercase text-[var(--muted)]">
                {day}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {days.map((day) => {
              const isSelected = dateToISO(day) === dateToISO(value)
              const isToday = dateToISO(day) === dateToISO(today)
              const outsideMonth = day.getMonth() !== viewMonth.getMonth()
              const future = day > today
              return (
                <button
                  key={dateToISO(day)}
                  type="button"
                  disabled={future}
                  onClick={() => chooseDate(day)}
                  aria-label={day.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
                  aria-pressed={isSelected}
                  className={`relative grid aspect-square place-items-center rounded-lg text-xs font-semibold transition ${
                    isSelected
                      ? 'gradient-bg text-white shadow-md'
                      : isToday
                        ? 'bg-[var(--soft-accent)] text-[var(--accent)]'
                        : outsideMonth
                          ? 'text-[var(--muted)] opacity-35'
                          : 'text-[var(--text)] hover:bg-[var(--hover)]'
                  } disabled:cursor-not-allowed disabled:opacity-20`}
                >
                  {day.getDate()}
                  {isToday && !isSelected && <span className="absolute bottom-1 size-1 rounded-full bg-[var(--accent)]" />}
                </button>
              )
            })}
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-[var(--border)] pt-3">
            <span className="text-[10px] text-[var(--muted)]">Future dates unavailable</span>
            <button
              type="button"
              onClick={() => chooseDate(today)}
              className="rounded-lg bg-[var(--soft-accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent)] transition hover:brightness-110"
            >
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

