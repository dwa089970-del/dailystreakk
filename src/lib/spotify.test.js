import test from 'node:test'
import assert from 'node:assert/strict'
import { spotifyEmbedUrl } from './spotify.js'

test('builds official Spotify embeds for track and playlist links', () => {
  assert.equal(
    spotifyEmbedUrl('https://open.spotify.com/track/0123456789abcdefghij?si=share'),
    'https://open.spotify.com/embed/track/0123456789abcdefghij',
  )
  assert.equal(
    spotifyEmbedUrl('https://open.spotify.com/intl-en/playlist/0123456789abcdefghij'),
    'https://open.spotify.com/embed/playlist/0123456789abcdefghij',
  )
})

test('rejects unsupported, malformed, and non-Spotify links', () => {
  assert.equal(spotifyEmbedUrl('https://open.spotify.com/album/0123456789abcdefghij'), '')
  assert.equal(spotifyEmbedUrl('https://not-spotify.example/track/0123456789abcdefghij'), '')
  assert.equal(spotifyEmbedUrl('javascript:alert(1)'), '')
  assert.equal(spotifyEmbedUrl('not a URL'), '')
})
