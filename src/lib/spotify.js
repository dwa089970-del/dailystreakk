export function spotifyEmbedUrl(value) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.hostname !== 'open.spotify.com') return ''
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts[0]?.startsWith('intl-')) parts.shift()
    if (parts[0] === 'embed') parts.shift()
    const [type, id] = parts
    if (!['track', 'playlist'].includes(type) || !/^[A-Za-z0-9]{10,40}$/.test(id || '')) return ''
    return `https://open.spotify.com/embed/${type}/${id}`
  } catch {
    return ''
  }
}
