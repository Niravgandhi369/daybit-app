import type { ActivityCategory, ClassificationType } from './classification.model'

export type Period = 'Daily' | 'Weekly' | 'Last 30 days'

export interface TopAppItem {
  name: string
  category: string
  time: string
  percent: number
  color: string
  initials: string
  status?: ClassificationType
  minutes?: number
  isStudy?: boolean
}

export interface TopDomainItem {
  name: string
  category: string
  duration: string
  visits: number
  color: string
  minutes?: number
}

export interface CategoryShare {
  name: ActivityCategory | string
  minutes?: number
  value?: number
  color: string
  percentage?: number
  icon?: any
  description?: string
}

export interface HourlyTrendPoint {
  time: string
  value: number
}

export interface DailyActivitySummary {
  date: string
  totalMinutes: number
  studyMinutes?: number
  productiveMinutes: number
  unproductiveMinutes: number
  neutralMinutes: number
  ambiguousMinutes?: number
  idleMinutes: number
  productivityScore: number
  focusGoalMinutes: number
  continuousFocusTargetMinutes?: number
  streakDays: number
  topApps: TopAppItem[]
  topDomains: TopDomainItem[]
  distribution: CategoryShare[]
  usage: HourlyTrendPoint[]
  productivity: { name: string; value: number; minutes: number; color: string }[]
  totalScreenTimeMinutes?: number
  activeAppMinutes?: number
  awakeIdleMinutes?: number
  otherAwakeMinutes?: number
  sleepLockedMinutes?: number
}

