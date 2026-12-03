import { useEffect, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api.js'
import { Badge } from '../components/ui/index.jsx'
import { drawSystemMap } from './drawSystemMap.js'

export default function SystemMap() {
  const diagram = useRef(null)
  const { data, isError } = useQuery({ queryKey: ['defaults'], queryFn: () => api('/cwf/defaults'), refetchInterval: 60_000 })
  useEffect(() => { drawSystemMap(diagram.current, data) }, [data])
  return <section className="panel system-map" aria-labelledby="system-map-heading">
    <div className="row spread"><h2 id="system-map-heading">System map</h2>{(data === null || isError) && <Badge>defaults unavailable</Badge>}</div>
    <svg ref={diagram} role="img" aria-label="cwf system map" viewBox="0 0 1400 1500" />
  </section>
}
