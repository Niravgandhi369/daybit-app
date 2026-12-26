import type { IAuthService, GoogleAuthResult } from '../contracts/IAuthService'
import type { User } from '../../models'
import { getStoredItem, setStoredItem, removeStoredItem } from '../../utils/storage'

const defaultUser: User = {
  id: 'usr-local-demo',
  email: 'alex.morgan@example.com',
  fullName: 'Alex Morgan',
  initials: 'AM',
  role: 'member',
  roles: ['member'],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  preferences: {
    accent: 'blue',
    mode: 'dark',
    startOfWeek: 'monday',
    dailyGoalMinutes: 300,
    soundEnabled: true,
    notificationsEnabled: true,
    streakReminders: true,
  },
}

export class MockAuthService implements IAuthService {
  getCurrentUser(): User | null {
    return getStoredItem<User | null>('user', defaultUser)
  }

  async login(email: string): Promise<User> {
    const user = { ...defaultUser, email }
    setStoredItem('user', user)
    return user
  }

  async register(name: string, email: string): Promise<User> {
    const initials = name
      .split(' ')
      .map((part) => part[0])
      .join('')
      .toUpperCase()
      .slice(0, 2)
    const user = { ...defaultUser, fullName: name, email, initials }
    setStoredItem('user', user)
    return user
  }

  isGoogleAuthConfigured(): boolean {
    const clientId = typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)
      : undefined
    return Boolean(clientId && clientId.trim().length > 0)
  }

  async signInWithGoogle(): Promise<GoogleAuthResult> {
    if (!this.isGoogleAuthConfigured()) {
      return {
        success: false,
        needsConfiguration: true,
        error:
          'Google OAuth is not configured. Setup requires a Google Cloud Client ID (VITE_GOOGLE_CLIENT_ID) and authorized redirect URI.',
      }
    }
    // Reserved for configured OAuth flow
    return {
      success: false,
      error: 'Google OAuth initialization failed or was cancelled.',
    }
  }

  logout(): void {
    removeStoredItem('user')
  }
}

export const authService = new MockAuthService()

