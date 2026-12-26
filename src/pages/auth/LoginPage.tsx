import { useState, type FormEvent } from 'react'
import { Mail } from 'lucide-react'
import {
  AuthField,
  AuthFormShell,
  Divider,
  GoogleButton,
  PasswordField,
} from './AuthShell'

export function LoginPage({
  onNavigate,
  onAuthenticate,
  onGoogleSignIn,
}: {
  onNavigate: (route: 'login' | 'register' | 'forgot') => void
  onAuthenticate: (email: string) => void
  onGoogleSignIn?: () => Promise<{ success: boolean; error?: string; needsConfiguration?: boolean }>
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)
  const [googleNotice, setGoogleNotice] = useState<string | null>(null)

  function submit(event: FormEvent) {
    event.preventDefault()
    const nextErrors: Record<string, string> = {}
    if (!/^\S+@\S+\.\S+$/.test(email)) nextErrors.email = 'Enter a valid email address.'
    if (password.length < 6) nextErrors.password = 'Password must be at least 6 characters.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return
    setSubmitting(true)
    window.setTimeout(() => onAuthenticate(email), 250)
  }

  async function handleGoogleClick() {
    if (!onGoogleSignIn) {
      setGoogleNotice('Google authentication is not configured in this environment.')
      return
    }
    const res = await onGoogleSignIn()
    if (!res.success && res.error) {
      setGoogleNotice(res.error)
    }
  }

  return (
    <AuthFormShell title="Welcome back" description="Sign in to see where your time goes and make every hour count.">
      {googleNotice && (
        <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
          <div className="font-semibold mb-1 flex items-center justify-between">
            <span>Google Sign-In Notice</span>
            <button
              type="button"
              onClick={() => setGoogleNotice(null)}
              className="text-amber-300 hover:text-white"
            >
              ✕
            </button>
          </div>
          <p className="leading-relaxed text-[11px] text-amber-200/90">{googleNotice}</p>
        </div>
      )}
      <form onSubmit={submit} noValidate>
        <div className="space-y-4">
          <AuthField
            label="Email address"
            type="email"
            value={email}
            autoComplete="email"
            onChange={setEmail}
            placeholder="you@example.com"
            error={errors.email}
            icon={<Mail className="size-[17px]" />}
          />
          <PasswordField
            label="Password"
            value={password}
            autoComplete="current-password"
            onChange={setPassword}
            error={errors.password}
          />
        </div>
        <div className="my-5 flex flex-wrap items-center justify-between gap-2.5">
          <label className="flex items-center gap-2 text-xs text-[var(--muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="size-4 rounded accent-[var(--accent)]"
            />
            Remember me
          </label>
          <button
            type="button"
            onClick={() => onNavigate('forgot')}
            className="text-xs font-semibold text-[var(--accent)] hover:opacity-75"
          >
            Forgot password?
          </button>
        </div>
        <button type="submit" disabled={submitting} className="primary-button h-12 w-full disabled:opacity-70">
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <Divider />
      <GoogleButton onClick={handleGoogleClick} />
      <p className="mt-6 text-center text-xs text-[var(--muted)]">
        New to Daybit?{' '}
        <button type="button" onClick={() => onNavigate('register')} className="font-semibold text-[var(--accent)]">
          Create an account
        </button>
      </p>
    </AuthFormShell>
  )
}

