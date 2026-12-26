import { Moon, Sun } from 'lucide-react'
import type { AccentColor, ColorMode } from '../../core/models'

export function ThemeControls({
  accent,
  mode,
  setAccent,
  setMode,
}: {
  accent: AccentColor
  mode: ColorMode
  setAccent: (accent: AccentColor) => void
  setMode: (mode: ColorMode) => void
}) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => setAccent(accent === 'blue' ? 'green' : 'blue')}
        className="grid size-10 place-items-center rounded-xl border border-[var(--border)] bg-[var(--card)] sm:hidden"
        aria-label={`Switch to ${accent === 'blue' ? 'green' : 'blue'} theme`}
      >
        <span className="gradient-bg size-4 rounded-full ring-2 ring-[var(--border)] ring-offset-2 ring-offset-[var(--card)]" />
      </button>
      <div className="theme-switcher hidden items-center rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 sm:flex">
        {(['blue', 'green'] as AccentColor[]).map((value) => (
          <button
            type="button"
            key={value}
            aria-label={`Use ${value} theme`}
            onClick={() => setAccent(value)}
            aria-pressed={accent === value}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
              accent === value ? 'gradient-bg text-white' : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            {value}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}
        className="flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 text-sm font-medium text-[var(--text)] transition hover:bg-[var(--hover)]"
        aria-label={`Switch to ${mode === 'dark' ? 'light' : 'dark'} mode`}
      >
        {mode === 'dark' ? <Moon className="size-4" /> : <Sun className="size-4" />}
        <span className="hidden md:inline">{mode === 'dark' ? 'Dark' : 'Light'}</span>
      </button>
    </div>
  )
}

