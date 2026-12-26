import type { User } from '../../models'

export interface GoogleAuthResult {
  success: boolean
  user?: User
  error?: string
  needsConfiguration?: boolean
}

export interface IAuthService {
  getCurrentUser(): User | null
  login(email: string): Promise<User>
  register(name: string, email: string): Promise<User>
  signInWithGoogle(): Promise<GoogleAuthResult>
  isGoogleAuthConfigured(): boolean
  logout(): void
}

