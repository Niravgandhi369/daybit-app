import { useState, type FormEvent } from 'react'
import { Mail, UserRound } from 'lucide-react'
import {
  AuthField,
  AuthFormShell,
  Divider,
  GoogleButton,
  PasswordField,
} from './AuthShell'

export function RegisterPage({
  onNavigate,
  onAuthenticate,
  onGoogleSignIn,
}: {
  onNavigate: (route: 'login' | 'register' | 'forgot') => void
  onAuthenticate: (name: string, email: string) => void
  onGoogleSignIn?: () => Promise<{ success: boolean; error?: string; needsConfiguration?: boolean }>
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [googleNotice, setGoogleNotice] = useState<string | null>(null)

  function submit(event: FormEvent) {
    event.preventDefault()
    const nextErrors: Record<string, string> = {}
    if (name.trim().length < 2) nextErrors.name = 'Enter your full name.'
    if (!/^\S+@\S+\.\S+$/.test(email)) nextErrors.email = 'Enter a valid email address.'
    if (password.length < 8) nextErrors.password = 'Use at least 8 characters.'
    if (confirm !== password) nextErrors.confirm = 'Passwords do not match.'
    setErrors(nextErrors)
    if (!Object.keys(nextErrors).length) onAuthenticate(name, email)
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
    <AuthFormShell title="Create your account" description="Start building a healthier, more intentional relationship with your screen time.">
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
        <div className="space-y-3.5">
          <AuthField
            label="Full name"
            value={name}
            autoComplete="name"
            onChange={setName}
            placeholder="Alex Morgan"
            error={errors.name}
            icon={<UserRound className="size-[17px]" />}
          />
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
            autoComplete="new-password"
            onChange={setPassword}
            error={errors.password}
          />
          <PasswordField
            label="Confirm password"
            value={confirm}
            autoComplete="new-password"
            onChange={setConfirm}
            error={errors.confirm}
          />
        </div>
        <button type="submit" className="primary-button mt-5 h-12 w-full">
          Create account
        </button>
      </form>
      <Divider />
      <GoogleButton onClick={handleGoogleClick} />
      <p className="mt-5 text-center text-xs text-[var(--muted)]">
        Already have an account?{' '}
        <button type="button" onClick={() => onNavigate('login')} className="font-semibold text-[var(--accent)]">
          Sign in
        </button>
      </p>
    </AuthFormShell>
  )
}

