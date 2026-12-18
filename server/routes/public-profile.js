import { requireUser } from '../auth.js'
import { getDb } from '../db.js'
import { allowMethod, ApiError, handleApiError, sendJson } from '../http.js'

const normalizeUsername = (value) => String(value || '').trim().replace(/^@/, '').toLowerCase()

export default async function handler(req, res) {
  if (!allowMethod(req, res, ['GET'])) return

  try {
    const viewer = await requireUser(req, res)
    const username = normalizeUsername(req.query?.username)
    if (!/^[a-z0-9_]{3,24}$/.test(username)) throw new ApiError(400, 'That profile address is invalid.')

    const sql = getDb()
    const [target] = await sql`
      SELECT u.id, u.name, u.username, u.profile_bio AS bio,
        u.profile_visibility AS visibility, u.avatar_url AS "avatarUrl", u.created_at AS "createdAt",
        p.total_xp AS xp, p.streak, p.best_streak AS "bestStreak",
        EXISTS (
          SELECT 1 FROM user_follows f
          WHERE f.follower_id = ${viewer.id}::uuid AND f.followed_id = u.id
        ) AS following,
        (
          SELECT fr.id FROM follow_requests fr
          WHERE fr.requester_id = ${viewer.id}::uuid AND fr.recipient_id = u.id AND fr.status = 'pending'
          LIMIT 1
        ) AS "followRequestId",
        EXISTS (
          SELECT 1 FROM user_blocks b
          WHERE (b.blocker_id = ${viewer.id}::uuid AND b.blocked_id = u.id)
             OR (b.blocker_id = u.id AND b.blocked_id = ${viewer.id}::uuid)
        ) AS blocked
      FROM app_users u
      JOIN user_progress p ON p.user_id = u.id
      WHERE lower(replace(u.username, '@', '')) = ${username}
      LIMIT 1
    `
    if (!target || target.blocked) throw new ApiError(404, 'That profile is not available.')

    const isSelf = target.id === viewer.id
    const following = Boolean(target.following)
    const canViewDetails = isSelf || target.visibility === 'public' || following
    const profile = {
      name: target.name,
      username: target.username.startsWith('@') ? target.username : `@${target.username}`,
      visibility: target.visibility,
      avatarUrl: target.avatarUrl || '',
    }

    if (!canViewDetails) {
      sendJson(res, 200, {
        profile,
        isSelf,
        following,
        followRequestPending: Boolean(target.followRequestId),
        followRequestId: target.followRequestId || null,
        canViewDetails: false,
        followerCount: null,
        followingCount: null,
      })
      return
    }
    Object.assign(profile, {
      bio: target.bio || '',
      createdAt: target.createdAt,
      level: Math.floor(Number(target.xp) / 250) + 1,
      xp: Number(target.xp),
      streak: Number(target.streak),
      bestStreak: Number(target.bestStreak),
    })

    const [stats] = await sql`
      SELECT COUNT(*)::integer AS "completedSessions",
        COALESCE(SUM(GREATEST(0, EXTRACT(EPOCH FROM (s.ends_at - s.started_at)) - s.paused_seconds)), 0)::bigint AS "totalStudySeconds",
        COUNT(DISTINCT (s.started_at AT TIME ZONE 'UTC')::date)::integer AS "activeDays"
      FROM focus_sessions s
      WHERE s.user_id = ${target.id}::uuid AND s.status = 'completed'
        AND s.started_at >= now() - interval '366 days'
    `
    const [followerCount] = await sql`
      SELECT COUNT(*)::integer AS count FROM user_follows WHERE followed_id = ${target.id}::uuid
    `
    const [followingCount] = await sql`
      SELECT COUNT(*)::integer AS count FROM user_follows WHERE follower_id = ${target.id}::uuid
    `
    const [followers, followingRows, activity, awards] = await Promise.all([
      sql`
        SELECT u.username, u.name, u.avatar_url AS "avatarUrl"
        FROM user_follows f JOIN app_users u ON u.id = f.follower_id
        WHERE f.followed_id = ${target.id}::uuid
          AND (u.profile_visibility = 'public' OR u.id = ${viewer.id}::uuid)
          AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE
            (b.blocker_id = ${viewer.id}::uuid AND b.blocked_id = u.id) OR
            (b.blocker_id = u.id AND b.blocked_id = ${viewer.id}::uuid))
        ORDER BY f.created_at DESC
      `,
      sql`
        SELECT u.username, u.name, u.avatar_url AS "avatarUrl"
        FROM user_follows f JOIN app_users u ON u.id = f.followed_id
        WHERE f.follower_id = ${target.id}::uuid
          AND (u.profile_visibility = 'public' OR u.id = ${viewer.id}::uuid)
          AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE
            (b.blocker_id = ${viewer.id}::uuid AND b.blocked_id = u.id) OR
            (b.blocker_id = u.id AND b.blocked_id = ${viewer.id}::uuid))
        ORDER BY f.created_at DESC
      `,
      sql`
        SELECT (s.started_at AT TIME ZONE 'UTC')::date::text AS date,
          COUNT(*)::integer AS "sessionCount"
        FROM focus_sessions s
        WHERE s.user_id = ${target.id}::uuid AND s.status = 'completed'
          AND s.started_at >= now() - interval '366 days'
        GROUP BY 1 ORDER BY 1
      `,
      sql`
        SELECT achievement_key AS key, awarded_at AS "awardedAt"
        FROM achievement_awards
        WHERE user_id = ${target.id}::uuid
        ORDER BY awarded_at DESC
      `,
    ])
    const people = (rows) => rows.map((row) => ({
      ...row,
      handle: row.username.startsWith('@') ? row.username : `@${row.username}`,
      avatarUrl: row.avatarUrl || '',
    }))

    sendJson(res, 200, {
      profile,
      isSelf,
      following,
      followRequestPending: Boolean(target.followRequestId),
      followRequestId: target.followRequestId || null,
      canViewDetails: true,
      followerCount: Number(followerCount.count),
      followingCount: Number(followingCount.count),
      followers: people(followers),
      followingPeople: people(followingRows),
      stats: {
        completedSessions: Number(stats.completedSessions),
        totalStudySeconds: Number(stats.totalStudySeconds),
        activeDays: Number(stats.activeDays),
      },
      activity,
      achievements: awards,
    })
  } catch (error) {
    handleApiError(res, error)
  }
}
