import authLogin from './routes/auth/login.js'
import authLogout from './routes/auth/logout.js'
import authMe from './routes/auth/me.js'
import authPassword from './routes/auth/password.js'
import challenges from './routes/challenges.js'
import challengeById from './routes/challenges/[id].js'
import challengeJoin from './routes/challenges/join.js'
import community from './routes/community.js'
import communityComments from './routes/community/comments.js'
import communityLikes from './routes/community/likes.js'
import communityActions from './routes/community/actions.js'
import health from './routes/health.js'
import groups from './routes/groups.js'
import groupRoom from './routes/group-room.js'
import follows from './routes/follows.js'
import achievements from './routes/achievements.js'
import leaderboard from './routes/leaderboard.js'
import profile from './routes/profile.js'
import publicProfile from './routes/public-profile.js'
import profileData from './routes/profile-data.js'
import progress from './routes/progress.js'
import sessions from './routes/sessions.js'
import sessionById from './routes/sessions/[id].js'
import { sendJson } from './http.js'

const routeHandlers = new Map([
  ['auth/login', authLogin],
  ['auth/logout', authLogout],
  ['auth/me', authMe],
  ['auth/password', authPassword],
  ['challenges', challenges],
  ['challenges/join', challengeJoin],
  ['community', community],
  ['community/comments', communityComments],
  ['community/likes', communityLikes],
  ['community/actions', communityActions],
  ['health', health],
  ['groups', groups],
  ['groups/room', groupRoom],
  ['follows', follows],
  ['achievements', achievements],
  ['leaderboard', leaderboard],
  ['profile', profile],
  ['profile-data', profileData],
  ['progress', progress],
  ['sessions', sessions],
])

export function resolveApiRoute(pathname) {
  const path = pathname.replace(/^\/api(?:\/|$)/, '').replace(/\/$/, '')
  const handler = routeHandlers.get(path)
  if (handler) return { handler, params: {} }

  const challengeMatch = /^challenges\/([^/]+)$/.exec(path)
  const sessionMatch = /^sessions\/([^/]+)$/.exec(path)
  const profileMatch = /^profile\/([^/]+)$/.exec(path)
  const match = challengeMatch || sessionMatch || profileMatch
  if (!match) return null

  let id
  try {
    id = decodeURIComponent(match[1])
  } catch {
    return null
  }
  if (profileMatch) return { handler: publicProfile, params: { username: id } }
  return { handler: challengeMatch ? challengeById : sessionById, params: { id } }
}

export async function dispatchApiRequest(req, res) {
  let pathname
  try {
    pathname = new URL(req.url, 'http://localhost').pathname
  } catch {
    sendJson(res, 400, { error: 'Request path is invalid.' })
    return
  }

  const route = resolveApiRoute(pathname)
  if (!route) {
    sendJson(res, 404, { error: 'API route not found.' })
    return
  }

  req.query = { ...(req.query || {}), ...route.params }
  await route.handler(req, res)
}
