import { useMemo } from 'react'
import {
  AppUsagePage,
  WebsiteUsagePage,
  ActivityTimelinePage,
  IdleDetectionPage,
  ClassificationPage,
  ReportsPage,
  SettingsPage,
} from './pages/dashboard'

export type DashboardPageName =
  | 'App Usage'
  | 'Website Usage'
  | 'Activity Timeline'
  | 'Idle Detection'
  | 'Classification'
  | 'Reports'
  | 'Settings & Privacy'

export default function DashboardPage({ page }: { page: DashboardPageName }) {
  const pages = useMemo<Record<DashboardPageName, React.ReactNode>>(
    () => ({
      'App Usage': <AppUsagePage />,
      'Website Usage': <WebsiteUsagePage />,
      'Activity Timeline': <ActivityTimelinePage />,
      'Idle Detection': <IdleDetectionPage />,
      Classification: <ClassificationPage />,
      Reports: <ReportsPage />,
      'Settings & Privacy': <SettingsPage />,
    }),
    [],
  )

  return pages[page] || null
}

export {
  AppUsagePage,
  WebsiteUsagePage,
  ActivityTimelinePage,
  IdleDetectionPage,
  ClassificationPage,
  ReportsPage,
  SettingsPage,
}
