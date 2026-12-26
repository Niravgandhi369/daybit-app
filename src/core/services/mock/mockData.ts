import {
  AppWindow,
  Code2,
  Globe2,
  MessageSquare,
  Play,
  TimerOff,
} from 'lucide-react'
import type {
  ActivityTimelineEntry,
  TopAppItem,
  TopDomainItem,
  IdleSession,
  CategoryShare,
  HourlyTrendPoint,
} from '../../models'
import { addDays, startOfWeek, seedForDate } from '../../utils/date'

export const mockTrendData = [
  { day: 'Mon', apps: 280, web: 140, idle: 34 },
  { day: 'Tue', apps: 326, web: 148, idle: 42 },
  { day: 'Wed', apps: 310, web: 165, idle: 28 },
  { day: 'Thu', apps: 345, web: 152, idle: 31 },
  { day: 'Fri', apps: 295, web: 138, idle: 46 },
  { day: 'Sat', apps: 160, web: 92, idle: 65 },
  { day: 'Sun', apps: 140, web: 80, idle: 58 },
]

export const mockCategoryData: CategoryShare[] = [
  { name: 'Development', value: 42, color: '#3C9BD7' },
  { name: 'Design', value: 24, color: '#A879F7' },
  { name: 'Communication', value: 18, color: '#D259A8' },
  { name: 'Other', value: 16, color: '#7F8CA1' },
]

export const mockDomains: TopDomainItem[] = [
  { name: 'github.com', category: 'Development', duration: '54m', visits: 38, color: '#3C9BD7' },
  { name: 'figma.com', category: 'Design', duration: '36m', visits: 19, color: '#A879F7' },
  { name: 'stackoverflow.com', category: 'Development', duration: '22m', visits: 14, color: '#E99B4B' },
  { name: 'docs.google.com', category: 'Productivity', duration: '19m', visits: 9, color: '#50BF8B' },
  { name: 'youtube.com', category: 'Media', duration: '17m', visits: 6, color: '#E06D6D' },
]

export const mockTimelineSessions = [
  { time: '9:00', duration: '1h 15m', title: 'Development focus', detail: 'VS Code · daybit-dashboard', color: '#3C9BD7', width: '78%' },
  { time: '10:20', duration: '24m', title: 'Design review', detail: 'Figma · Overview concepts', color: '#A879F7', width: '48%' },
  { time: '11:00', duration: '18m', title: 'Team communication', detail: 'Slack · #product-design', color: '#D259A8', width: '36%' },
  { time: '11:30', duration: '42m', title: 'Idle / lunch break', detail: 'No keyboard or mouse activity', color: '#E99B4B', width: '55%' },
  { time: '12:20', duration: '52m', title: 'Research', detail: 'Chrome · github.com, docs', color: '#E2675E', width: '64%' },
  { time: '1:25', duration: '1h 08m', title: 'Implementation', detail: 'VS Code · dashboard pages', color: '#3C9BD7', width: '72%' },
]

export const mockIdleSessions: IdleSession[] = [
  {
    id: '1',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    startTime: '2026-03-18T11:32:00Z',
    endTime: '2026-03-18T12:14:00Z',
    durationSeconds: 42 * 60,
    thresholdMinutes: 5,
    context: 'Lunch break',
    status: 'Confirmed',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T11:32:00Z',
    updatedAt: '2026-03-18T12:14:00Z',
    deletedAt: null,
  },
  {
    id: '2',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    startTime: '2026-03-18T14:48:00Z',
    endTime: '2026-03-18T14:59:00Z',
    durationSeconds: 11 * 60,
    thresholdMinutes: 5,
    context: 'Away from desk',
    status: 'Auto-detected',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T14:48:00Z',
    updatedAt: '2026-03-18T14:59:00Z',
    deletedAt: null,
  },
  {
    id: '3',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    startTime: '2026-03-18T16:06:00Z',
    endTime: '2026-03-18T16:13:00Z',
    durationSeconds: 7 * 60,
    thresholdMinutes: 5,
    context: 'Short break',
    status: 'Auto-detected',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-18T16:06:00Z',
    updatedAt: '2026-03-18T16:13:00Z',
    deletedAt: null,
  },
  {
    id: '4',
    deviceId: 'dev-desktop-local',
    userId: 'usr-local-demo',
    startTime: '2026-03-17T15:21:00Z',
    endTime: '2026-03-17T15:37:00Z',
    durationSeconds: 16 * 60,
    thresholdMinutes: 5,
    context: 'Meeting',
    status: 'Edited',
    syncStatus: 'synced',
    version: 1,
    createdAt: '2026-03-17T15:21:00Z',
    updatedAt: '2026-03-17T15:37:00Z',
    deletedAt: null,
  },
]

export const mockReportTrend = [
  { period: 'Oct', score: 58, focus: 3.4 },
  { period: 'Nov', score: 61, focus: 3.8 },
  { period: 'Dec', score: 59, focus: 3.6 },
  { period: 'Jan', score: 64, focus: 4.1 },
  { period: 'Feb', score: 67, focus: 4.4 },
  { period: 'Mar', score: 71, focus: 4.7 },
]

export const mockRecentActivity: ActivityTimelineEntry[] = [
  { id: '1', app: 'VS Code', detail: 'daybit-dashboard · Visual Studio Code', category: 'Development', type: 'Productive', time: '4:18 PM', duration: '48 min', icon: Code2, color: '#3C9BD7' },
  { id: '2', app: 'Figma', detail: 'Daybit dashboard concepts & design tokens', category: 'Design', type: 'Productive', time: '3:22 PM', duration: '41 min', icon: AppWindow, color: '#A879F7' },
  { id: '3', app: 'Away from desk', detail: 'Idle session · Step away from screen', category: 'Inactivity', type: 'Idle', time: '2:56 PM', duration: '14 min', icon: TimerOff, color: '#E6A653' },
  { id: '4', app: 'github.com', detail: 'PR #12 review & merge · Chrome', category: 'Code Review', type: 'Productive', time: '2:30 PM', duration: '22 min', icon: Globe2, color: '#68717D' },
  { id: '5', app: 'Slack', detail: '#product-design sync discussion', category: 'Communication', type: 'Neutral', time: '2:05 PM', duration: '16 min', icon: MessageSquare, color: '#D259A8' },
  { id: '6', app: 'YouTube', detail: 'React 19 Server Components deep dive', category: 'Media', type: 'Unproductive', time: '1:34 PM', duration: '18 min', icon: Play, color: '#EF4444' },
]

export const mockApps: TopAppItem[] = [
  { name: 'VS Code', category: 'Development', time: '2 hr 35 min', percent: 100, color: '#3C9BD7', initials: '</>', status: 'Productive', minutes: 155 },
  { name: 'Chrome', category: 'Web & research', time: '1 hr 42 min', percent: 66, color: '#E2675E', initials: 'C', status: 'Productive', minutes: 102 },
  { name: 'Figma', category: 'Design', time: '56 min', percent: 36, color: '#A879F7', initials: 'F', status: 'Productive', minutes: 56 },
  { name: 'Slack', category: 'Communication', time: '29 min', percent: 19, color: '#D259A8', initials: 'S', status: 'Neutral', minutes: 29 },
]

export function generateDashboardData(selectedDate: Date, period: 'Daily' | 'Weekly') {
  const seed = seedForDate(selectedDate)
  const factor = 0.88 + (seed % 19) / 100
  const dailyPoints: HourlyTrendPoint[] = [18, 31, 46, 39, 57, 36, 62, 69, 55, 64].map((value, index) => ({
    time: ['8am', '9am', '10am', '11am', '12pm', '1pm', '2pm', '3pm', '4pm', '5pm'][index],
    value: Math.round((value + ((seed + index * 7) % 9) - 4) * factor),
  }))
  const week = startOfWeek(selectedDate)
  const weeklyPoints: HourlyTrendPoint[] = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(week, index)
    const daySeed = seedForDate(date)
    const weekendFactor = index > 4 ? 0.58 : 1
    return {
      time: date.toLocaleDateString('en-US', { weekday: 'short' }),
      value: Math.round((350 + (daySeed % 86)) * weekendFactor),
    }
  })
  const productivePercent = Math.min(76, 60 + (seed % 11))
  const dailyTotal = Math.round(402 * factor)
  const total = period === 'Daily' ? dailyTotal : weeklyPoints.reduce((sum, point) => sum + point.value, 0)
  const productive = Math.round(total * (productivePercent / 100))
  const idle = period === 'Daily' ? 36 + (seed % 13) : 238 + (seed % 47)
  const distributionBase = [
    { name: 'Development', ratio: 0.385 },
    { name: 'Browsing', ratio: 0.254 },
    { name: 'Design', ratio: 0.139 },
    { name: 'Communication', ratio: 0.117 },
    { name: 'Other', ratio: 0.105 },
  ]

  return {
    usage: period === 'Daily' ? dailyPoints : weeklyPoints,
    total,
    productive,
    idle,
    score: productivePercent,
    productivity: [
      { name: 'Productive', value: productivePercent, minutes: productive, color: 'var(--accent)' },
      { name: 'Unproductive', value: 100 - productivePercent, minutes: total - productive, color: '#F5A65B' },
    ],
    distribution: distributionBase.map((item) => ({
      name: item.name,
      minutes: Math.round(total * item.ratio),
    })),
  }
}

