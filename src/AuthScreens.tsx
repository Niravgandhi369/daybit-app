import { AuthShell, LoginPage, RegisterPage, ForgotPasswordPage } from './pages/auth'

export type AuthRoute = 'login' | 'register' | 'forgot'

export default function AuthScreens({
  route,
  navigate,
  authenticate,
}: {
  route: AuthRoute
  navigate: (route: AuthRoute) => void
  authenticate: (emailOrName?: string, email?: string) => void
}) {
  return (
    <AuthShell>
      {route === 'login' && <LoginPage onNavigate={navigate} onAuthenticate={(e) => authenticate(e)} />}
      {route === 'register' && <RegisterPage onNavigate={navigate} onAuthenticate={(n, e) => authenticate(n, e)} />}
      {route === 'forgot' && <ForgotPasswordPage onNavigate={navigate} />}
    </AuthShell>
  )
}

export { LoginPage, RegisterPage, ForgotPasswordPage, AuthShell }
