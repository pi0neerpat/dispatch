export function displayName(name) {
  if (typeof name !== 'string') return ''
  const readable = name.replace(/^\d{4}[- ]?\d{2}[- ]?\d{2}[- ]+/, '').replaceAll('-', ' ')
  return readable.trim() ? readable : name
}
