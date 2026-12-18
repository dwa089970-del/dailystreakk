import { randomUUID } from 'node:crypto'
import { requireUser } from '../auth.js'
import { getDb } from '../db.js'
import { uploadSessionPhoto } from '../supabase.js'
import { allowMethod, assertSameOrigin, handleApiError, readJson, sendJson, ApiError } from '../http.js'

export default async function handler(req, res) {
  if (!allowMethod(req, res, ['GET', 'POST', 'DELETE'])) return

  try {
    const user = await requireUser(req, res)
    const sql = getDb()
    if (req.method === 'GET') {
      const url = new URL(req.url, 'http://localhost')
      const feedMode = url.searchParams.get('feed') === 'following' ? 'following' : 'for-you'
      if (url.searchParams.get('focusOnly') === '1') {
        const focusing = await sql`
          SELECT u.name, u.username AS handle, u.avatar_url AS "avatarUrl",
            c.title AS challenge, s.ends_at AS "endsAt"
          FROM focus_sessions s
          JOIN app_users u ON u.id = s.user_id
          JOIN challenges c ON c.id = s.challenge_id
          WHERE s.status = 'active' AND s.ends_at > now()
            AND (u.profile_visibility = 'public' OR u.id = ${user.id} OR EXISTS (
              SELECT 1 FROM user_follows f WHERE f.follower_id = ${user.id} AND f.followed_id = u.id
            ))
            AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE
              (b.blocker_id = ${user.id} AND b.blocked_id = s.user_id) OR
              (b.blocker_id = s.user_id AND b.blocked_id = ${user.id}))
          ORDER BY s.started_at DESC
          LIMIT 30
        `
        sendJson(res, 200, { focusing })
        return
      }
      const limit = Math.min(30, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '20', 10) || 20))
      const cursorValue = url.searchParams.get('cursor')
      let cursor = null
      if (cursorValue) {
        try {
          cursor = JSON.parse(Buffer.from(cursorValue, 'base64url').toString('utf8'))
          if (!Number.isFinite(Number(cursor.score)) || !cursor.createdAt || !/^[0-9a-f-]{36}$/i.test(cursor.id)) throw new Error('invalid')
        } catch {
          throw new ApiError(400, 'Feed cursor is invalid. Refresh the feed and try again.')
        }
      }
      const hasCursor = Boolean(cursor)
      const cursorScore = cursor ? Number(cursor.score) : 0
      const cursorCreatedAt = cursor?.createdAt || '1970-01-01T00:00:00.000Z'
      const cursorId = cursor?.id || '00000000-0000-0000-0000-000000000000'
      const posts = await sql`
        WITH candidates AS (
          SELECT p.id, p.user_id, u.name, u.username AS handle, u.avatar_url AS "avatarUrl",
            p.body AS text, p.challenge_title AS challenge, p.photo_url AS image,
            p.created_at AS "createdAt",
            (SELECT count(*)::integer FROM post_likes l WHERE l.post_id = p.id) AS likes,
            EXISTS(SELECT 1 FROM post_likes l WHERE l.post_id = p.id AND l.user_id = ${user.id}) AS liked,
            COALESCE((
              SELECT jsonb_agg(jsonb_build_object('name', cu.name, 'username', cu.username, 'avatarUrl', cu.avatar_url, 'body', c.body) ORDER BY c.created_at)
              FROM post_comments c JOIN app_users cu ON cu.id = c.user_id
              WHERE c.post_id = p.id
                AND (cu.profile_visibility = 'public' OR cu.id = ${user.id}
                  OR EXISTS (SELECT 1 FROM user_follows cf WHERE cf.follower_id = ${user.id} AND cf.followed_id = cu.id))
                AND NOT EXISTS (SELECT 1 FROM user_blocks cb WHERE
                  (cb.blocker_id = ${user.id} AND cb.blocked_id = cu.id) OR
                  (cb.blocker_id = cu.id AND cb.blocked_id = ${user.id}))
            ), '[]'::jsonb) AS comments,
            CASE WHEN ${feedMode} = 'following'
              THEN EXTRACT(EPOCH FROM p.created_at)::double precision
              ELSE (
                0.35 * EXP(-GREATEST(0, EXTRACT(EPOCH FROM (now() - p.created_at))) / 604800.0)
                + 0.25 * CASE WHEN p.challenge_id IS NOT NULL AND EXISTS (
                    SELECT 1 FROM focus_sessions own
                    WHERE own.user_id = ${user.id} AND own.challenge_id = p.challenge_id
                      AND own.created_at > now() - interval '30 days'
                  ) THEN 1.0 ELSE 0.0 END
                + 0.20 * LEAST(1.0, LN(1.0 + (SELECT count(*) FROM post_likes rank_likes WHERE rank_likes.post_id = p.id) + (SELECT count(*) FROM post_comments ec WHERE ec.post_id = p.id)) / LN(101.0))
                + 0.15 * CASE WHEN p.session_id IS NOT NULL THEN 1.0 ELSE 0.0 END
                + 0.05 * CASE WHEN EXISTS (
                    SELECT 1 FROM user_follows ff WHERE ff.follower_id = ${user.id} AND ff.followed_id = p.user_id
                  ) THEN 1.0 ELSE 0.0 END
              )::double precision
            END AS rank_score
          FROM community_posts p
          JOIN app_users u ON u.id = p.user_id
          WHERE (u.profile_visibility = 'public' OR u.id = ${user.id}
              OR EXISTS (SELECT 1 FROM user_follows vf WHERE vf.follower_id = ${user.id} AND vf.followed_id = u.id))
            AND (${feedMode} <> 'following' OR EXISTS (
              SELECT 1 FROM user_follows ff WHERE ff.follower_id = ${user.id} AND ff.followed_id = p.user_id
            ))
            AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE
              (b.blocker_id = ${user.id} AND b.blocked_id = p.user_id) OR
              (b.blocker_id = p.user_id AND b.blocked_id = ${user.id}))
        ), page AS (
          SELECT * FROM candidates c
          WHERE NOT ${hasCursor} OR
            (c.rank_score, c."createdAt", c.id) <
            (${cursorScore}::double precision, ${cursorCreatedAt}::timestamptz, ${cursorId}::uuid)
          ORDER BY c.rank_score DESC, c."createdAt" DESC, c.id DESC
          LIMIT ${limit + 1}
        )
        SELECT * FROM page
        ORDER BY rank_score DESC, "createdAt" DESC, id DESC
      `
      const hasMore = posts.length > limit
      const pagePosts = posts.slice(0, limit)
      const last = pagePosts[pagePosts.length - 1]
      const nextCursor = hasMore && last
        ? Buffer.from(JSON.stringify({ score: Number(last.rank_score), createdAt: last.createdAt, id: last.id })).toString('base64url')
        : null
      const focusing = await sql`
        SELECT u.name, u.username AS handle, u.avatar_url AS "avatarUrl",
          c.title AS challenge, s.ends_at AS "endsAt"
        FROM focus_sessions s
        JOIN app_users u ON u.id = s.user_id
        JOIN challenges c ON c.id = s.challenge_id
        WHERE s.status = 'active' AND s.ends_at > now()
          AND (u.profile_visibility = 'public' OR u.id = ${user.id} OR EXISTS (
            SELECT 1 FROM user_follows f WHERE f.follower_id = ${user.id} AND f.followed_id = u.id
          ))
          AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE
            (b.blocker_id = ${user.id} AND b.blocked_id = s.user_id) OR
            (b.blocker_id = s.user_id AND b.blocked_id = ${user.id}))
        ORDER BY s.started_at DESC
        LIMIT 30
      `
      sendJson(res, 200, {
        feed: feedMode,
        posts: pagePosts.map((post) => ({
          ...post,
          handle: post.handle.startsWith('@') ? post.handle : '@' + post.handle,
          avatar: post.name.split(/\s+/).filter(Boolean).map((part) => part[0]).join('').slice(0, 2).toUpperCase(),
          avatarUrl: post.avatarUrl || '',
          time: new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(
            -Math.max(0, Math.floor((Date.now() - new Date(post.createdAt).getTime()) / 60_000)),
            'minute',
          ),
          likes: Number(post.likes),
          liked: Boolean(post.liked),
          comments: Array.isArray(post.comments) ? post.comments : [],
        })),
        focusing,
        nextCursor,
      })
      return
    }

    if (req.method === 'DELETE') {
      assertSameOrigin(req)
      const body = await readJson(req, 16 * 1024)
      const postId = typeof body.postId === 'string' ? body.postId : ''
      if (!/^[0-9a-f-]{36}$/i.test(postId)) throw new ApiError(400, 'Post id is invalid.')
      const [deleted] = await sql`
        DELETE FROM community_posts
        WHERE id = ${postId}::uuid AND user_id = ${user.id}
        RETURNING id
      `
      if (!deleted) throw new ApiError(404, 'Post not found or you do not have permission to delete it.')
      sendJson(res, 200, { id: deleted.id, deleted: true })
      return
    }

    assertSameOrigin(req)
    const body = await readJson(req, 3 * 1024 * 1024)
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : null
    const photoData = typeof body.photoData === 'string' ? body.photoData : null
    if (!text || text.length > 220) throw new ApiError(400, 'Write a post between 1 and 220 characters.')
    if (photoData && !sessionId) throw new ApiError(400, 'A session photo must be attached to a completed session.')
    if (sessionId && !/^[0-9a-f-]{36}$/i.test(sessionId)) throw new ApiError(400, 'Session id is invalid.')

    let photoUrl = null
    let photoPath = null
    let challengeTitle = ''
    if (sessionId) {
      const [session] = await sql`
        SELECT s.id, s.challenge_id, c.title AS challenge_title, s.photo_path
        FROM focus_sessions s
        JOIN challenges c ON c.id = s.challenge_id
        WHERE s.id = ${sessionId}::uuid AND s.user_id = ${user.id} AND s.status = 'completed'
      `
      if (!session) throw new ApiError(404, 'Completed session not found.')
      if (session.photo_path) {
        // Treat a retry after a lost response as success when the original post exists.
        const [existingPost] = await sql`
          SELECT id FROM community_posts
          WHERE session_id = ${sessionId}::uuid AND user_id = ${user.id}
          LIMIT 1
        `
        if (existingPost) {
          sendJson(res, 200, { id: existingPost.id, alreadyPosted: true })
          return
        }
        throw new ApiError(409, 'This session photo is already attached to a highlight.')
      }
      if (photoData) {
        const uploaded = await uploadSessionPhoto({ userId: user.id, sessionId, data: photoData })
        photoPath = uploaded.path
        photoUrl = uploaded.url
        challengeTitle = session.challenge_title
      } else {
        throw new ApiError(400, 'Choose a photo for your session highlight.')
      }
    }

    const postId = randomUUID()
    const [post] = sessionId
      ? await sql`
          WITH saved_session AS (
            UPDATE focus_sessions
            SET photo_path = ${photoPath}
            WHERE id = ${sessionId}::uuid AND user_id = ${user.id}
              AND status = 'completed' AND photo_path IS NULL
            RETURNING id
          )
          INSERT INTO community_posts (id, user_id, session_id, challenge_id, challenge_title, body, photo_url)
          SELECT ${postId}, ${user.id}, saved_session.id, s.challenge_id, ${challengeTitle}, ${text}, ${photoUrl}
          FROM saved_session
          JOIN focus_sessions s ON s.id = saved_session.id
          RETURNING id
        `
      : await sql`
          INSERT INTO community_posts (id, user_id, body)
          VALUES (${postId}, ${user.id}, ${text})
          RETURNING id
        `
    if (!post) throw new ApiError(409, 'This session already has a photo highlight.')
    sendJson(res, 201, { id: post.id })
  } catch (error) {
    handleApiError(res, error)
  }
}
