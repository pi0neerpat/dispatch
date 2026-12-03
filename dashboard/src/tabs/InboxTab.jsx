import { useQuery } from '@tanstack/react-query'
import { api } from '../lib/api.js'

export default function InboxTab() {
  const { data, isPending, isError } = useQuery({ queryKey: ['inbox'], queryFn: () => api('/inbox-url') })
  return <section className="stack">
    <div className="row spread"><h2>cwf inbox</h2>
      {data?.url && <a className="button button--outline" href={data.url} target="_blank" rel="noreferrer">Open inbox</a>}
    </div>
    {isPending ? <p role="status">Loading inbox…</p> : !data?.url ?
      <p role="status">{isError ? 'Could not load the inbox URL.' : 'Inbox unavailable. Start cwf inbox to create an access key.'}</p> :
      <>
        {/* The inbox serves another origin; iframe load events cannot reveal its cookie or HTTP status. */}
        <p className="muted">If the embedded inbox cannot sign in, use Open inbox.</p>
        <iframe className="inbox-frame" title="cwf inbox" src={data.url} referrerPolicy="no-referrer" />
      </>}
  </section>
}
