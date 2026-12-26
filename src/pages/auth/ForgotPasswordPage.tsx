import { useState, type FormEvent } from 'react'
import { ArrowLeft, Check, Mail } from 'lucide-react'
import { AuthField, AuthFormShell } from './AuthShell'

export function ForgotPasswordPage({
  onNavigate,
}: {
  onNavigate: (route: 'login' | 'register' | 'forgot') => void
}) {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError('Enter a valid email address.')
      return
    }
    setError('')
    setSent(true)
  }

  if (sent) {
    return (
      <AuthFormShell title="Check your inbox" description={`We sent a password reset link to ${email}.`}>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft-accent)] p-5 text-center">
          <div className="gradient-bg mx-auto grid size-12 place-items-center rounded-full text-white">
            <Check className="size-6" />
          </div>
          <div className="mt-4 text-sm font-semibold text-[var(--text)]">Reset link sent</div>
          <p className="mt-1 text-xs leading-5 text-[var(--muted)]">
            It may take a minute to arrive. Remember to check your spam folder.
          </p>
        </div>
        <button type="button" onClick={() => onNavigate('login')} className="primary-button mt-5 h-12 w-full">
          Back to login
        </button>
        <button
          type="button"
          onClick={() => setSent(false)}
          className="mt-4 w-full text-center text-xs font-semibold text-[var(--accent)]"
        >
          Use a different email
        </button>
      </AuthFormShell>
    )
  }

  return (
    <AuthFormShell title="Reset your password" description="Enter the email linked to your Daybit account and we’ll send you a reset link.">
      <form onSubmit={submit} noValidate>
        <AuthField
          label="Email address"
          type="email"
          value={email}
          autoComplete="email"
          onChange={setEmail}
          placeholder="you@example.com"
          error={error}
          icon={<Mail className="size-[17px]" />}
        />
        <button type="submit" className="primary-button mt-5 h-12 w-full">
          Send reset link
        </button>
      </form>
      <button
        type="button"
        onClick={() => onNavigate('login')}
        className="mx-auto mt-6 flex items-center gap-2 text-xs font-semibold text-[var(--muted)] transition hover:text-[var(--text)]"
      >
        <ArrowLeft className="size-3.5" /> Back to login
      </button>
    </AuthFormShell>
  )
}

