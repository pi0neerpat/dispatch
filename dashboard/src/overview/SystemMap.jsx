import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api.js'
import { Badge } from '../components/ui/index.jsx'
import { drawSystemMap } from './drawSystemMap.js'

export default function SystemMap() {
  const diagram = useRef(null)
  const { data: defaults, isError } = useQuery({ queryKey: ['defaults'], queryFn: () => api('/cwf/defaults'), refetchInterval: 60_000 })
  const { data: health } = useQuery({ queryKey: ['health'], queryFn: () => api('/cwf/health'), refetchInterval: 30_000 })
  const { data: repos } = useQuery({ queryKey: ['cwf-repos'], queryFn: () => api('/cwf/repos'), refetchInterval: 60_000 })
  useEffect(() => { drawSystemMap(diagram.current, { defaults, health, repos }) }, [defaults, health, repos])
  return <section className="panel system-map" aria-labelledby="system-map-heading">
    <div className="row spread">
      <h2 id="system-map-heading">System map</h2>
      <div className="row tight">
        {health?.current_sha && <Badge>cwf {health.current_sha.slice(0, 7)}</Badge>}
        {(defaults === null || isError) && <Badge>defaults unavailable</Badge>}
      </div>
    </div>
    <svg ref={diagram} role="img" aria-label="cwf system map" viewBox="0 0 1200 840" />
  </section>
}
