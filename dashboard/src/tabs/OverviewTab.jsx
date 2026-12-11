import { useEffect, useState } from 'react'
import TaskDrawer from '../overview/TaskDrawer.jsx'
import WidgetHost from '../widgets/WidgetHost.jsx'
import { setOpenTaskHandler } from '../widgets/uebersicht-shim.js'

export default function OverviewTab() {
  const [selectedTask, setSelectedTask] = useState(null)
  useEffect(() => {
    setOpenTaskHandler(setSelectedTask)
    return () => setOpenTaskHandler(null)
  }, [])
  return <div className="overview">
    <div className="overview-top">
      <WidgetHost name="alerts" title="Status" />
      <WidgetHost name="spent" title="Spend" />
      <WidgetHost name="agents" title="Agents" />
    </div>
    <WidgetHost name="cfw" title="Workflows" onSelectTask={setSelectedTask} />
    <WidgetHost name="proof" title="Receipts" onSelectTask={setSelectedTask} />
    {selectedTask && <TaskDrawer taskKey={selectedTask} close={() => setSelectedTask(null)} />}
  </div>
}
