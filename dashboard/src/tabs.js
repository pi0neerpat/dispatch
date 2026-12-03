import { lazy } from 'react'
import { Inbox, LayoutDashboard, Layers } from 'lucide-react'
import OverviewTab from './tabs/OverviewTab.jsx'
import InboxTab from './tabs/InboxTab.jsx'

const StagingTab = lazy(() => import('./tabs/StagingTab.jsx'))

export const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, component: OverviewTab },
  { id: 'staging', label: 'Staging', icon: Layers, component: StagingTab },
  { id: 'inbox', label: 'Inbox', icon: Inbox, component: InboxTab },
]
