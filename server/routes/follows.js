import { requireUser } from '../auth.js'
import { getDb } from '../db.js'
import { allowMethod, assertSameOrigin, handleApiError, readJson, sendJson, ApiError } from '../http.js'

function normalizeHandle(value) {
  return typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : ''
}

export default async function handler(req, res) {
  if (!allowMethod(req, res, ['GET', 'POST', 'DELETE'])) return
  try {
    const user = await requireUser(req, res)
    const sql = getDb()
    const url = new URL(req.url, 'http://localhost')

    if (req.method === 'GET') {
      const search = (url.searchParams.get('search') || '').trim().replace(/^@/, '').toLowerCase()
      if (search.length >= 2) {
        const people = await sql`
          SELECT u.id, u.name, u.username, u.avatar_url AS "avatarUrl",
            u.profile_visibility AS visibility,
            EXISTS (SELECT 1 FROM user_follows f WHERE f.follower_id = ${user.id} AND f.followed_id = u.id) AS following,
            EXISTS (SELECT 1 FROM follow_requests fr WHERE fr.requester_id = ${user.id} AND fr.recipient_id = u.id AND fr.status = 'pending') AS "requestPending"
          FROM app_users u
          WHERE u.id <> ${user.id}
            AND lower(replace(u.username, '@', '')) LIKE ${search + '%'}
            AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE
              (b.blocker_id = ${user.id} AND b.blocked_id = u.id) OR
              (b.blocker_id = u.id AND b.blocked_id = ${user.id}))
          ORDER BY u.profile_visibility = 'public' DESC, u.username
          LIMIT 8
        `
        sendJson(res, 200, { people: people.map(p => ({ ...p, handle: p.username.startsWith('@') ? p.username : '@' + p.username, avatarUrl: p.avatarUrl || '', following: Boolean(p.following), requestPending: Boolean(p.requestPending) })) })
        return
      }
      const [rows, followers, incoming, outgoing] = await Promise.all([
        sql`
          SELECT target.username
          FROM user_follows f JOIN app_users target ON target.id = f.followed_id
          WHERE f.follower_id = ${user.id}
          ORDER BY f.created_at DESC
        `,
        sql`
          SELECT source.username
          FROM user_follows f JOIN app_users source ON source.id = f.follower_id
          WHERE f.followed_id = ${user.id}
          ORDER BY f.created_at DESC
        `,
        sql`
          SELECT fr.id, fr.created_at AS "createdAt", u.name, u.username,
            u.avatar_url AS "avatarUrl"
          FROM follow_requests fr JOIN app_users u ON u.id = fr.requester_id
          WHERE fr.recipient_id = ${user.id} AND fr.status = 'pending'
            AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE
              (b.blocker_id = ${user.id} AND b.blocked_id = u.id) OR
              (b.blocker_id = u.id AND b.blocked_id = ${user.id}))
          ORDER BY fr.created_at DESC LIMIT 30
        `,
        sql`
          SELECT fr.id, u.username
          FROM follow_requests fr JOIN app_users u ON u.id = fr.recipient_id
          WHERE fr.requester_id = ${user.id} AND fr.status = 'pending'
          ORDER BY fr.created_at DESC
        `,
      ])
      sendJson(res, 200, {
        following: rows.map(row => row.username.startsWith('@') ? row.username : '@' + row.username),
        followers: followers.map(row => row.username.startsWith('@') ? row.username : '@' + row.username),
        followingCount: rows.length,
        followerCount: followers.length,
        incomingRequests: incoming.map(row => ({ ...row, handle: row.username.startsWith('@') ? row.username : '@' + row.username, avatarUrl: row.avatarUrl || '' })),
        outgoingRequests: outgoing.map(row => ({ id: row.id, handle: row.username.startsWith('@') ? row.username : '@' + row.username })),
      })
      return
    }

    assertSameOrigin(req)
    const body = await readJson(req)
    if (body.action) {
      const requestId = typeof body.requestId === 'string' ? body.requestId : ''
      if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new ApiError(400, 'Follow request is invalid.')
      if (body.action === 'accept') {
        const [accepted] = await sql`
          WITH accepted AS (
            UPDATE follow_requests fr SET status = 'accepted', responded_at = now()
            WHERE fr.id = ${requestId}::uuid AND fr.recipient_id = ${user.id} AND fr.status = 'pending'
              AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE
                (b.blocker_id = ${user.id} AND b.blocked_id = fr.requester_id) OR
                (b.blocker_id = fr.requester_id AND b.blocked_id = ${user.id}))
            RETURNING requester_id, recipient_id
          ), linked AS (
            INSERT INTO user_follows (follower_id, followed_id)
            SELECT requester_id, recipient_id FROM accepted
            ON CONFLICT DO NOTHING RETURNING follower_id
          )
          SELECT requester_id FROM accepted
        `
        if (!accepted) throw new ApiError(404, 'This follow request is no longer available.')
        sendJson(res, 200, { accepted: true })
        return
      }
      if (body.action === 'decline') {
        const [declined] = await sql`
          UPDATE follow_requests SET status = 'declined', responded_at = now()
          WHERE id = ${requestId}::uuid AND recipient_id = ${user.id} AND status = 'pending'
          RETURNING id
        `
        if (!declined) throw new ApiError(404, 'This follow request is no longer available.')
        sendJson(res, 200, { declined: true })
        return
      }
      if (body.action === 'cancel') {
        const [cancelled] = await sql`
          UPDATE follow_requests SET status = 'cancelled', responded_at = now()
          WHERE id = ${requestId}::uuid AND requester_id = ${user.id} AND status = 'pending'
          RETURNING id
        `
        if (!cancelled) throw new ApiError(404, 'This follow request is no longer available.')
        sendJson(res, 200, { cancelled: true })
        return
      }
      throw new ApiError(400, 'Choose a supported follow-request action.')
    }

    const handle = normalizeHandle(body.handle)
    if (!/^[a-z0-9_]{3,24}$/.test(handle)) throw new ApiError(400, 'Choose a valid username to follow.')
    const [target] = await sql`
      SELECT id, profile_visibility AS visibility FROM app_users
      WHERE lower(replace(username, '@', '')) = ${handle}
    `
    if (!target) throw new ApiError(404, 'That account could not be found.')
    if (target.id === user.id) throw new ApiError(400, 'You cannot follow your own account.')
    const [blocked] = await sql`
      SELECT 1 FROM user_blocks WHERE
        (blocker_id = ${user.id} AND blocked_id = ${target.id}) OR
        (blocker_id = ${target.id} AND blocked_id = ${user.id}) LIMIT 1
    `
    if (blocked) throw new ApiError(404, 'That account is not available.')

    if (req.method === 'POST') {
      if (target.visibility === 'private') {
        const [alreadyFollowing] = await sql`
          SELECT 1 FROM user_follows WHERE follower_id = ${user.id} AND followed_id = ${target.id}
        `
        if (alreadyFollowing) {
          sendJson(res, 200, { following: true, handle: '@' + handle })
          return
        }
        const [request] = await sql`
          INSERT INTO follow_requests (requester_id, recipient_id)
          VALUES (${user.id}, ${target.id})
          ON CONFLICT (requester_id, recipient_id) WHERE status = 'pending' DO NOTHING
          RETURNING id
        `
        sendJson(res, 200, { following: false, requestPending: true, requestId: request?.id || null, handle: '@' + handle })
        return
      }
      await sql`
        INSERT INTO user_follows (follower_id, followed_id)
        VALUES (${user.id}, ${target.id})
        ON CONFLICT (follower_id, followed_id) DO NOTHING
      `
      sendJson(res, 200, { following: true, handle: '@' + handle })
      return
    }

    await sql`
      DELETE FROM user_follows
      WHERE follower_id = ${user.id} AND followed_id = ${target.id}
    `
    sendJson(res, 200, { following: false, handle: '@' + handle })
  } catch (error) {
    if (error.code === '42P01') {
      sendJson(res, 503, { error: 'Community follow requests are not available until the latest database migration is applied.' })
      return
    }
    handleApiError(res, error)
  }
}
