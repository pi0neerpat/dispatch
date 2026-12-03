import SystemMap from '../overview/SystemMap.jsx'
import WidgetHost from '../widgets/WidgetHost.jsx'

export default function OverviewTab() {
  return <div className="overview">
    <div className="overview-top">
      <SystemMap />
      <aside className="stack">
        <WidgetHost name="alerts" title="Status" />
        <WidgetHost name="spent" title="Spend" />
        <WidgetHost name="agents" title="Agents" />
      </aside>
    </div>
    <WidgetHost name="cfw" title="Workflows" />
    <WidgetHost name="proof" title="Receipts" />
  </div>
}
