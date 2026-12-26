export type AccentColor = 'blue' | 'green'
export type ColorMode = 'dark' | 'light'

export type UserRole = 'member' | 'mentor' | 'admin'

export interface UserPreferences {
  accent: AccentColor
  mode: ColorMode
  startOfWeek: 'monday' | 'sunday'
  dailyGoalMinutes: number
  soundEnabled?: boolean
  notificationsEnabled?: boolean
  streakReminders?: boolean
}

export interface User {
  id: string
  email: string
  fullName: string
  avatarUrl?: string
  initials: string
  role?: UserRole
  roles?: UserRole[]
  createdAt: string
  updatedAt: string
  preferences: UserPreferences
}

export interface AuthSession {
  token: string
  user: User
  expiresAt: string
}

