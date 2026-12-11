import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api.js'

export default function OrganismTab() {
  const { data, isPending, isError } = useQuery({ queryKey: ['config'], queryFn: () => api('/config') })
  const url = data?.organismUrl
  return <section className="organism-page">
    <div className="row spread"><h2>Organism</h2>
      {url && <a className="button button--outline" href={url} target="_blank" rel="noreferrer">Open organism</a>}
    </div>
    {isPending ? <p role="status">Loading organism…</p> : !url ?
      <p role="status">{isError ? 'Could not load the organism URL.' : 'Organism unavailable.'}</p> :
      <>
        {/* Organism serves another origin; iframe load events cannot reveal its HTTP status. */}
        <p className="muted">If the embedded view does not load, use Open organism.</p>
        <iframe className="organism-frame" title="Organism" src={url} referrerPolicy="no-referrer" />
      </>}
  </section>
}
