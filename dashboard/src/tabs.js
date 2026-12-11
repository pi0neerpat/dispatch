import { lazy } from 'react'
import { Activity, Orbit, Dna, Inbox, LayoutDashboard, Layers, Map as MapIcon, Wrench } from 'lucide-react'
import OverviewTab from './tabs/OverviewTab.jsx'
import InboxTab from './tabs/InboxTab.jsx'
import OrganismTab from './tabs/OrganismTab.jsx'

const StagingTab = lazy(() => import('./tabs/StagingTab.jsx'))
const SreTab = lazy(() => import('./tabs/SreTab.jsx'))
const SystemTab = lazy(() => import('./tabs/SystemTab.jsx'))
const OverseerTab = lazy(() => import('./tabs/OverseerTab.jsx'))
const SystemMapTab = lazy(() => import('./overview/SystemMap.jsx'))

export const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, component: OverviewTab },
  { id: 'staging', label: 'Staging', icon: Layers, component: StagingTab },
  { id: 'inbox', label: 'Inbox', icon: Inbox, component: InboxTab },
  { id: 'sre', label: 'SRE', icon: Wrench, component: SreTab },
  { id: 'system', label: 'System', icon: Activity, component: SystemTab },
  { id: 'system-map', label: 'System map', icon: MapIcon, component: SystemMapTab },
  { id: 'overseer', label: 'Overseer', icon: Orbit, component: OverseerTab },
  { id: 'organism', label: 'Organism', icon: Dna, component: OrganismTab },
]
