import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, BookOpen, CheckCircle2, Clock3, MessageCircle, Send, Users, RefreshCw, CircleHelp, FileText, Megaphone } from 'lucide-react'
import { apiRequest } from '../lib/api'

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).map(part => part[0]).join('').slice(0, 2).toUpperCase()
}
function countdown(seconds) {
  const value = Math.max(0, Number(seconds) || 0)
  const minutes = Math.floor(value / 60)
  return `${String(minutes).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
}

export default function StudyRoom({ group, profile, onBack, notify }) {
  const [room, setRoom] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [postType, setPostType] = useState('update')
  const [sending, setSending] = useState(false)
  const [now, setNow] = useState(Date.now())

  const refresh = useCallback(async (quiet = false) => {
    if (!group?.id) return
    try {
      const data = await apiRequest(`/api/groups/room?groupId=${encodeURIComponent(group.id)}`)
      setRoom({ ...data, loadedAt: Date.now() })
      setError('')
    } catch (err) {
      setError(err.message || 'The study room could not be loaded.')
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [group?.id])

  useEffect(() => {
    setLoading(true)
    refresh()
    const poll = window.setInterval(() => refresh(true), 10000)
    const heartbeat = () => apiRequest('/api/groups/room', { method: 'POST', body: { action: 'heartbeat', groupId: group.id } }).catch(() => {})
    heartbeat()
    const presence = window.setInterval(heartbeat, 20000)
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => { window.clearInterval(poll); window.clearInterval(presence); window.clearInterval(tick) }
  }, [refresh])

  const members = room?.members || []
  const posts = room?.posts || []
  const activeCount = members.filter(person => person.status === 'active').length
  const sendPost = async (event) => {
    event.preventDefault()
    const body = message.trim()
    if (!body || sending) return
    setSending(true)
    try {
      await apiRequest('/api/groups/room', { method: 'POST', body: { groupId: group.id, body, type: postType } })
      setMessage('')
      await refresh(true)
    } catch (err) {
      notify?.(err.message || 'Your message could not be sent.')
    } finally {
      setSending(false)
    }
  }

  const postMeta = useMemo(() => ({
    question: { label: 'Question', Icon: CircleHelp },
    note: { label: 'Note', Icon: FileText },
    update: { label: 'Update', Icon: Megaphone },
  }), [])

  if (loading) return <section className="study-room-loading"><RefreshCw size={20} /> Opening your study room…</section>
  if (error && !room) return <section className="study-room-error"><button className="study-back-button" onClick={onBack}><ArrowLeft size={17}/> Back to groups</button><h2>We couldn't open this room</h2><p>{error}</p><button className="button-lime" onClick={() => refresh()}>Try again</button></section>

  return <section className="study-room">
    <button className="study-back-button" onClick={onBack}><ArrowLeft size={17}/> Back to groups</button>
    <header className="study-room-header">
      <div className="study-room-emblem"><BookOpen size={30}/></div>
      <div className="study-room-title">
        <span className="eyebrow">STUDY ROOM</span>
        <h1 className="font-display">{room?.group?.name || group.name}</h1>
        <p>{room?.group?.topic || group.topic || 'Study together, at your own pace.'}</p>
        <div className="study-room-meta"><span><Users size={14}/> {members.length}/10 members</span><span><BookOpen size={14}/> {room?.group?.visibility === 'private' ? 'Private group' : 'Public group'}</span></div>
      </div>
      <div className="study-live-pill"><i/> {activeCount} studying now</div>
    </header>

    <div className="study-room-layout">
      <div className="study-room-main">
        <section className="study-panel">
          <div className="study-panel-heading"><div><span className="eyebrow">TOGETHER, IN FOCUS</span><h2 className="font-display">Live study room</h2></div><span className="study-panel-count">{members.length} members</span></div>
          <p className="study-panel-subtitle">Everyone follows their own focus rhythm. Timers appear when a member starts studying.</p>
          <div className="study-member-grid">
            {members.map(person => {
              const status = person.status || 'online'
              const remaining = status === 'active' ? Math.max(0, Number(person.remainingSeconds) - Math.floor((now - (room?.loadedAt || now)) / 1000)) : Number(person.remainingSeconds || 0)
              return <article className={`study-member-card study-member-${status}`} key={person.id}>
                <div className="study-member-avatar-wrap">
                  {person.username && person.id !== profile?.id
                    ? <a href={`/profile/${encodeURIComponent(String(person.username).replace(/^@/, ''))}`} aria-label={`Open ${person.name}'s study profile`}>
                        {person.avatarUrl ? <img className="study-member-avatar" src={person.avatarUrl} alt={person.name}/> : <span className="study-member-avatar study-member-initials">{initials(person.name)}</span>}
                      </a>
                    : person.avatarUrl ? <img className="study-member-avatar" src={person.avatarUrl} alt={person.name}/> : <span className="study-member-avatar study-member-initials">{initials(person.name)}</span>}
                  <i className="study-status-dot" aria-label={status}/>
                </div>
                <strong className="study-member-name">{person.username && person.id !== profile?.id
                  ? <a href={`/profile/${encodeURIComponent(String(person.username).replace(/^@/, ''))}`}>{person.name}</a>
                  : person.name}{person.id === profile?.id ? ' · You' : ''}</strong>
                <span className="study-member-state">{status === 'active' ? 'Focusing' : status === 'paused' ? 'On break' : status === 'finished' ? 'Finished' : status === 'offline' ? 'Offline' : 'Online'}</span>
                {status === 'active' && <strong className="study-member-countdown" aria-label={`${countdown(remaining)} remaining`}>{countdown(remaining)} left</strong>}
                {status === 'paused' && <span className="study-member-session-note">Taking a break</span>}
                {status === 'finished' && <span className="study-member-session-note">Session completed</span>}
                {status === 'online' && <span className="study-member-session-note">Ready when you are</span>}{status === 'offline' && <span className="study-member-session-note">Away for now</span>}
              </article>
            })}
            {Array.from({ length: Math.max(0, 10 - members.length) }, (_, index) => <div className="study-member-empty" key={`empty-${index}`}><Users size={17}/><span>Open spot</span></div>)}
          </div>
        </section>

        <section className="study-panel study-discussion">
          <div className="study-panel-heading"><div><span className="eyebrow">LEARN OUT LOUD</span><h2 className="font-display">Group discussion</h2></div><span className="study-panel-count">{posts.length} posts</span></div>
          <div className="study-post-list">
            {posts.length ? posts.map(post => {
              const meta = postMeta[post.type] || postMeta.update
              const Icon = meta.Icon
              return <article className="study-post" key={post.id}>
                <a className="study-post-avatar-link" href={`/profile/${encodeURIComponent(String(post.username || '').replace(/^@/, ''))}`} aria-label={`Open ${post.name}'s study profile`}><span className="study-post-avatar">{post.avatarUrl ? <img src={post.avatarUrl} alt=""/> : initials(post.name)}</span></a>
                <div className="study-post-content"><div className="study-post-byline"><strong><a href={`/profile/${encodeURIComponent(String(post.username || '').replace(/^@/, ''))}`}>{post.name}</a></strong><span>{meta.label}</span><time>{new Date(post.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time></div><p>{post.body}</p></div>
                <Icon className="study-post-type-icon" size={16}/>
              </article>
            }) : <div className="study-discussion-empty"><MessageCircle size={22}/><strong>Start the conversation</strong><span>Ask a question, share a note, or post a small study update.</span></div>}
          </div>
          <form className="study-composer" onSubmit={sendPost}>
            <select aria-label="Message type" value={postType} onChange={event => setPostType(event.target.value)}><option value="update">Update or encouragement</option><option value="question">Question</option><option value="note">Note</option></select>
            <input value={message} onChange={event => setMessage(event.target.value)} maxLength={500} placeholder="Share something study-related…" aria-label="Write a group message"/>
            <button type="submit" disabled={!message.trim() || sending} aria-label="Send message"><Send size={17}/></button>
          </form>
        </section>
      </div>

      <aside className="study-room-aside">
        <section className="study-panel study-progress-panel"><span className="eyebrow">ROOM ACTIVITY</span><h2 className="font-display">Studying together</h2><div className="study-progress-number">{activeCount}<small> / {members.length || 10}</small></div><div className="study-progress-track"><span style={{ width: `${members.length ? activeCount / members.length * 100 : 0}%` }}/></div><p>Members currently in a focus session</p><div className="study-room-stat"><span>Room capacity</span><strong>{members.length}/10</strong></div><div className="study-room-stat"><span>Available places</span><strong>{Math.max(0, 10 - members.length)}</strong></div><div className="study-weekly-goal"><div><span className="eyebrow">WEEKLY GROUP GOAL</span><strong>{room?.group?.weeklyCompletedSessions || 0} / {room?.group?.weeklyGoalSessions || 20} sessions</strong></div><div className="study-progress-track"><span style={{ width: `${Math.min(100, (Number(room?.group?.weeklyCompletedSessions || 0) / Number(room?.group?.weeklyGoalSessions || 20)) * 100)}%` }}/></div><p>Focus sessions completed by all members in the last 7 days.</p></div></section>
        <section className="study-panel study-room-guidelines"><CheckCircle2 size={20}/><h3>Room agreement</h3><p>Keep messages useful, kind, and connected to learning. Respect everyone's focus time.</p></section>
      </aside>
    </div>
  </section>
}
