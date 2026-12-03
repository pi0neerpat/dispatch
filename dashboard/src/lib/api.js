export async function api(path, { method = 'GET', body, text = false, signal } = {}) {
  const response = await fetch(`/api${path}`, {
    method, signal, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.error ?? `Request failed (${response.status})`)
  }
  return text ? response.text() : response.json()
}
