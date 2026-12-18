import { randomUUID } from 'node:crypto'
import { requireUser } from '../auth.js'
import { getDb } from '../db.js'
import { allowMethod, assertSameOrigin, handleApiError, readJson, sendJson, ApiError } from '../http.js'

export default async function handler(req, res) {
  if (!allowMethod(req, res, ['GET', 'POST'])) return
  try {
    const user = await requireUser(req, res)
    const sql = getDb()
    const url = new URL(req.url, 'http://localhost')
    const groupId = req.method === 'GET'
      ? (url.searchParams.get('groupId') || '')
      : ''

    if (req.method === 'GET') {
      if (!/^[0-9a-f-]{36}$/i.test(groupId)) throw new ApiError(400, 'Group id is invalid.')
      const [group] = await sql`
        SELECT g.id, g.name, g.topic, g.icon, g.visibility, g.weekly_goal_sessions AS "weeklyGoalSessions",
          COUNT(gm.user_id)::integer AS members,
          (SELECT COUNT(*)::integer FROM focus_sessions fs JOIN group_memberships members ON members.user_id = fs.user_id AND members.group_id = g.id WHERE fs.status = 'completed' AND fs.completed_at >= now() - interval '7 days') AS "weeklyCompletedSessions",
          BOOL_OR(gm.user_id = ${user.id}::uuid) AS joined
        FROM habit_groups g
        LEFT JOIN group_memberships gm ON gm.group_id = g.id
        WHERE g.id = ${groupId}::uuid
        GROUP BY g.id
      `
      if (!group) throw new ApiError(404, 'Study group not found.')
      if (!group.joined) throw new ApiError(403, 'Join this group to enter its study room.')

      const members = await sql`
        SELECT u.id, u.name, u.username, u.avatar_url AS "avatarUrl", gm.role,
          CASE
            WHEN fs.status = 'active' AND fs.ends_at > now() THEN 'active'
            WHEN fs.status = 'active' THEN 'finished'
            WHEN fs.status = 'paused' THEN 'paused'
            WHEN recent.status = 'completed' THEN 'finished'
            WHEN presence.last_seen_at > now() - interval '60 seconds' THEN 'online'
            ELSE 'offline'
          END AS status,
          CASE WHEN fs.status = 'active' THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (fs.ends_at - now()))))::integer
            WHEN fs.status = 'paused' THEN COALESCE(fs.paused_remaining_seconds, 0)
            ELSE NULL END AS "remainingSeconds",
          CASE WHEN fs.status IN ('active', 'paused') THEN c.title ELSE NULL END AS "sessionTitle"
        FROM group_memberships gm
        JOIN app_users u ON u.id = gm.user_id
        LEFT JOIN LATERAL (
          SELECT s.status, s.ends_at, s.paused_remaining_seconds, s.challenge_id
          FROM focus_sessions s
          WHERE s.user_id = u.id AND s.status IN ('active', 'paused')
          ORDER BY s.started_at DESC LIMIT 1
        ) fs ON true
        LEFT JOIN challenges c ON c.id = fs.challenge_id
        LEFT JOIN study_group_presence presence ON presence.group_id = gm.group_id AND presence.user_id = gm.user_id
        LEFT JOIN LATERAL (
          SELECT s.status FROM focus_sessions s
          WHERE s.user_id = u.id AND s.status = 'completed'
            AND s.completed_at > now() - interval '2 hours'
          ORDER BY s.completed_at DESC LIMIT 1
        ) recent ON fs.status IS NULL
        WHERE gm.group_id = ${groupId}::uuid
        ORDER BY CASE WHEN gm.role = 'owner' THEN 0 ELSE 1 END, gm.joined_at ASC
      `
      const posts = await sql`
        SELECT p.id, p.post_type AS type, p.body, p.created_at AS "createdAt",
          u.name, u.username, u.avatar_url AS "avatarUrl"
        FROM study_group_posts p
        JOIN app_users u ON u.id = p.user_id
        WHERE p.group_id = ${groupId}::uuid
        ORDER BY p.created_at DESC
        LIMIT 40
      `
      sendJson(res, 200, { group, members, posts })
      return
    }

    assertSameOrigin(req)
    const body = await readJson(req, 8 * 1024)
    const targetGroupId = typeof body.groupId === 'string' ? body.groupId : ''
    if (body.action === 'heartbeat') {
      if (!/^[0-9a-f-]{36}$/i.test(targetGroupId)) throw new ApiError(400, 'Group id is invalid.')
      const [membership] = await sql`SELECT 1 FROM group_memberships WHERE group_id = ${targetGroupId}::uuid AND user_id = ${user.id}::uuid`
      if (!membership) throw new ApiError(403, 'Only group members can update room presence.')
      await sql`INSERT INTO study_group_presence (group_id, user_id, last_seen_at)
        VALUES (${targetGroupId}::uuid, ${user.id}::uuid, now())
        ON CONFLICT (group_id, user_id) DO UPDATE SET last_seen_at = now()`
      sendJson(res, 200, { ok: true })
      return
    }
    const message = typeof body.body === 'string' ? body.body.trim() : ''
    const type = ['question', 'note', 'update'].includes(body.type) ? body.type : 'update'
    if (!/^[0-9a-f-]{36}$/i.test(targetGroupId)) throw new ApiError(400, 'Group id is invalid.')
    if (!message || message.length > 500) throw new ApiError(400, 'Write a message between 1 and 500 characters.')

    const [membership] = await sql`
      SELECT 1 FROM group_memberships WHERE group_id = ${targetGroupId}::uuid AND user_id = ${user.id}::uuid
    `
    if (!membership) throw new ApiError(403, 'Only group members can post in this study room.')

    const [post] = await sql`
      INSERT INTO study_group_posts (id, group_id, user_id, post_type, body)
      VALUES (${randomUUID()}::uuid, ${targetGroupId}::uuid, ${user.id}::uuid, ${type}, ${message})
      RETURNING id, post_type AS type, body, created_at AS "createdAt"
    `
    sendJson(res, 201, { post: { ...post, name: user.name, username: user.username, avatarUrl: user.avatarUrl || '' } })
  } catch (error) {
    if (error.code === '42P01' || error.code === '42703') {
      sendJson(res, 503, { error: 'Study rooms are not ready yet. Apply migration 016 first.' })
      return
    }
    handleApiError(res, error)
  }
}
