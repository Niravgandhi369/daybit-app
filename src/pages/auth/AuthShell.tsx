import { useState, type ReactNode } from 'react'
import { Eye, EyeOff, LockKeyhole, Moon, ShieldCheck, Sparkles, Sun } from 'lucide-react'
import type { AccentColor, ColorMode } from '../../core/models'
import { DaybitIcon } from '../../components/ui/DaybitIcon'
import { useTheme } from '../../state'

export function DaybitMark({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-3 select-none ${className}`}>
      <div className="daybit-logo-tile grid size-11 shrink-0 place-items-center rounded-[14px]">
        <DaybitIcon className="size-[24px] text-white" />
      </div>
      <div className="flex flex-col justify-center">
        <div className="text-[20px] font-bold leading-none tracking-[-0.035em] text-[var(--text)] lg:text-white">
          Daybit
        </div>
        <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.18em] leading-none text-[var(--muted)] lg:text-white/80">
          Activity insights
        </div>
      </div>
    </div>
  )
}

export function AuthThemeControls() {
  const { accent, mode, setAccent, setMode } = useTheme()
  return (
    <div className="flex items-center gap-2">
      <div className="flex rounded-xl border border-[var(--border)] bg-[var(--card)] p-1 shadow-sm">
        {(['blue', 'green'] as AccentColor[]).map((value) => (
          <button
            key={value}
            type="button"
            aria-label={`Use ${value} theme`}
            aria-pressed={accent === value}
            onClick={() => setAccent(value)}
            className={`flex h-8 items-center gap-2 rounded-lg px-2.5 text-xs font-semibold capitalize transition ${
              accent === value ? 'gradient-bg text-white' : 'text-[var(--muted)] hover:text-[var(--text)]'
            }`}
          >
            <span className={`size-2 rounded-full ${value === 'blue' ? 'bg-[#5792F0]' : 'bg-[#50BF8B]'}`} />
            <span className="hidden sm:inline">{value}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        aria-label={`Switch to ${mode === 'dark' ? 'light' : 'dark'} mode`}
        onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}
        className="icon-button"
      >
        {mode === 'dark' ? <Moon className="size-[18px]" /> : <Sun className="size-[18px]" />}
      </button>
    </div>
  )
}

export function AuthField({
  label,
  type = 'text',
  value,
  placeholder,
  icon,
  error,
  autoComplete,
  onChange,
  trailing,
}: {
  label: string
  type?: string
  value: string
  placeholder: string
  icon: ReactNode
  error?: string
  autoComplete?: string
  onChange: (value: string) => void
  trailing?: ReactNode
}) {
  return (
    <label className="block">
      <span className="mb-2 block text-xs font-semibold text-[var(--text)]">{label}</span>
      <span className="relative block">
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--muted)]">
          {icon}
        </span>
        <input
          type={type}
          value={value}
          autoComplete={autoComplete}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-invalid={Boolean(error)}
          className={`h-12 w-full rounded-xl border bg-[var(--hover)] pl-11 pr-11 text-sm text-[var(--text)] outline-none transition placeholder:text-[var(--muted)] ${
            error
              ? 'border-[#E86E74] focus:border-[#E86E74]'
              : 'border-[var(--border)] focus:border-[var(--accent)] focus:bg-[var(--card)]'
          }`}
        />
        {trailing && <span className="absolute right-1.5 top-1/2 -translate-y-1/2">{trailing}</span>}
      </span>
      {error && <span className="mt-1.5 block text-[11px] font-medium text-[#E86E74]">{error}</span>}
    </label>
  )
}

export function PasswordField({
  label,
  value,
  error,
  autoComplete,
  onChange,
}: {
  label: string
  value: string
  error?: string
  autoComplete: string
  onChange: (value: string) => void
}) {
  const [visible, setVisible] = useState(false)
  return (
    <AuthField
      label={label}
      type={visible ? 'text' : 'password'}
      value={value}
      error={error}
      autoComplete={autoComplete}
      onChange={onChange}
      placeholder="Enter your password"
      icon={<LockKeyhole className="size-[17px]" />}
      trailing={
        <button
          type="button"
          aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible(!visible)}
          className="grid size-9 place-items-center rounded-lg text-[var(--muted)] transition hover:bg-[var(--hover)] hover:text-[var(--text)]"
        >
          {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      }
    />
  )
}

export function Divider() {
  return (
    <div className="my-5 flex items-center gap-3">
      <span className="h-px flex-1 bg-[var(--border)]" />
      <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--muted)]">or</span>
      <span className="h-px flex-1 bg-[var(--border)]" />
    </div>
  )
}

export function GoogleButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-12 w-full items-center justify-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--card)] text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--hover)]"
    >
      <span className="grid size-5 place-items-center rounded-full bg-white text-xs font-bold text-[#4285F4] shadow-sm">G</span>
      Continue with Google
    </button>
  )
}

export function AuthFormShell({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <div className="w-full max-w-[430px]">
      <div className="mb-6 sm:mb-7 lg:hidden">
        <DaybitMark />
      </div>
      <div className="mb-6 sm:mb-7">
        <h1 className="text-2xl font-bold tracking-[-0.045em] text-[var(--text)] sm:text-[32px]">{title}</h1>
        <p className="mt-2 max-w-sm text-sm leading-6 text-[var(--muted)]">{description}</p>
      </div>
      {children}
    </div>
  )
}

export function AuthShell({ children }: { children: ReactNode }) {
  const { accent, mode } = useTheme()
  return (
    <div className="daybit-app tempo-app min-h-screen" data-accent={accent} data-mode={mode}>
      <header className="absolute inset-x-0 top-0 z-20 flex h-16 sm:h-20 items-center justify-between px-4 sm:px-8 lg:px-10">
        <div className="flex items-center gap-4">
          <div className="hidden lg:block lg:translate-y-1.5">
            <DaybitMark />
          </div>
          <a
            href="#landing"
            onClick={(e) => {
              e.preventDefault()
              window.location.hash = 'landing'
            }}
            className="text-xs font-semibold text-[var(--muted)] hover:text-[var(--text)] transition cursor-pointer flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 hover:bg-[var(--hover)]"
          >
            <span>←</span>
            <span>Daybit Website</span>
          </a>
        </div>
        <div className="ml-auto">
          <AuthThemeControls />
        </div>
      </header>
      <main className="grid min-h-screen lg:grid-cols-[minmax(420px,0.9fr)_minmax(500px,1.1fr)]">
        <section className="relative hidden overflow-hidden p-10 lg:flex lg:flex-col lg:justify-end">
          <div className="gradient-bg absolute inset-5 rounded-[28px]" />
          <div className="absolute -left-16 top-24 size-72 rounded-full border border-white/15" />
          <div className="absolute left-20 top-44 size-80 rounded-full border border-white/10" />
          <div className="relative max-w-md p-8 text-white">
            <div className="mb-7 grid size-12 place-items-center rounded-2xl bg-white/15 backdrop-blur">
              <DaybitIcon className="size-6 text-white" />
            </div>
            <blockquote className="text-[28px] font-semibold leading-[1.25] tracking-[-0.035em]">
              “A calmer, clearer way to understand your digital day.”
            </blockquote>
            <div className="mt-7 flex items-center gap-3 text-sm text-white/75">
              <ShieldCheck className="size-[18px]" />
              Mock authentication · Your data stays local
            </div>
          </div>
        </section>
        <section className="flex items-center justify-center px-4 pb-8 pt-20 sm:px-10 sm:py-24 lg:px-14">
          {children}
        </section>
      </main>
    </div>
  )
}

