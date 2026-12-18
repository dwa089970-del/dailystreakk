import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Award, Clock3, LockKeyhole, Users } from 'lucide-react'
import { apiRequest } from '../lib/api'

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
}

function ProfilePeople({ title, people = [] }) {
  return <section className="public-profile-people">
    <h2>{title} <span>{people.length}</span></h2>
    {people.length
      ? <div>{people.map((person) => <a key={person.handle} href={`/profile/${encodeURIComponent(person.handle.replace(/^@/, ''))}`}>
          <span className="public-profile-person-avatar">{person.avatarUrl ? <img src={person.avatarUrl} alt="" /> : initials(person.name)}</span>
          <span><strong>{person.name}</strong><small>{person.handle}</small></span>
        </a>)}</div>
      : <p>No public accounts to show yet.</p>}
  </section>
}

export default function PublicProfile({ handle }) {
  const [record, setRecord] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const loadProfile = useCallback(async () => {
    const data = await apiRequest(`/api/profile/${encodeURIComponent(handle)}`)
    setRecord(data)
  }, [handle])

  useEffect(() => {
    let active = true
    setRecord(null)
    setError('')
    setLoading(true)
    apiRequest(`/api/profile/${encodeURIComponent(handle)}`)
      .then((data) => { if (active) setRecord(data) })
      .catch((err) => { if (active) setError(err.message || 'This profile could not be loaded.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [handle])

  const toggleFollow = async () => {
    if (!record || busy) return
    setBusy(true)
    setError('')
    try {
      if (record.followRequestPending && record.followRequestId) {
        await apiRequest('/api/follows', { method: 'POST', body: { action: 'cancel', requestId: record.followRequestId } })
      } else {
        await apiRequest('/api/follows', {
          method: record.following ? 'DELETE' : 'POST',
          body: { handle: record.profile.username },
        })
      }
      await loadProfile()
    } catch (err) {
      setError(err.message || 'Your follow status could not be updated.')
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <div className="public-profile-state" role="status">Loading profile…</div>
  if (error && !record) return <section className="public-profile-state" role="alert"><p>{error}</p><a href="/">Return to DailyStreak</a></section>
  if (!record) return null

  const profile = record.profile
  const totalHours = Math.floor((record.stats?.totalStudySeconds || 0) / 3600)
  const totalMinutes = Math.floor(((record.stats?.totalStudySeconds || 0) % 3600) / 60)
  const achievements = record.achievements || []
  const activity = record.activity || []
  const activityByDate = new Map(activity.map((day) => [day.date, day.sessionCount]))
  const today = new Date()
  const days = Array.from({ length: 84 }, (_, index) => {
    const date = new Date(today)
    date.setDate(today.getDate() - (83 - index))
    const key = date.toISOString().slice(0, 10)
    return { key, count: activityByDate.get(key) || 0 }
  })

  return <main className="public-profile-page">
    <a className="public-profile-back" href="/"><ArrowLeft size={16} /> Back to DailyStreak</a>
    <header className="public-profile-header">
      <div className="public-profile-identity">
        <span className="public-profile-avatar">{profile.avatarUrl ? <img src={profile.avatarUrl} alt={`${profile.name}'s profile`} /> : initials(profile.name)}</span>
        <div><span className="eyebrow">STUDY PROFILE</span><h1>{profile.name}</h1><p>{profile.username}{profile.bio ? ` · ${profile.bio}` : ''}</p></div>
      </div>
      <div className="public-profile-actions">
        {record.isSelf
          ? <a className="button-outline" href="/">Your account</a>
          : <button className={`button-outline ${record.following ? 'is-following' : ''}`} onClick={toggleFollow} disabled={busy}>
              {busy ? 'Saving…' : record.following ? 'Following' : record.followRequestPending ? 'Requested' : profile.visibility === 'private' ? 'Request to follow' : 'Follow'}
            </button>}
        <span className={`public-profile-privacy ${profile.visibility === 'public' ? 'is-public' : ''}`}>
          {profile.visibility === 'public' ? <Users size={14} /> : <LockKeyhole size={14} />}
          {profile.visibility === 'public' ? 'Public profile' : 'Private profile'}
        </span>
      </div>
    </header>
    {error && <p className="public-profile-error" role="alert">{error}</p>}
    {!record.canViewDetails
      ? <section className="public-profile-private"><LockKeyhole size={23} /><h2>This study profile is private</h2><p>Send a follow request to see their public study progress. They choose whether to approve it.</p></section>
      : <>
        <section className="public-profile-stats" aria-label="Study statistics">
          <article><span>FOCUS SESSIONS</span><strong>{record.stats.completedSessions.toLocaleString()}</strong><small>completed</small></article>
          <article><span>STUDY TIME</span><strong>{totalHours}h {totalMinutes}m</strong><small>recorded focus time</small></article>
          <article><span>STREAK</span><strong>{profile.streak} days</strong><small>best: {profile.bestStreak} days</small></article>
          <article><span>CONNECTIONS</span><strong>{record.followerCount.toLocaleString()} / {record.followingCount.toLocaleString()}</strong><small>followers / following</small></article>
        </section>
        <section className="public-profile-section">
          <div className="public-profile-section-heading"><div><span className="eyebrow">CONSISTENCY, NOT PERFECTION</span><h2>Recent study activity</h2></div><span><Clock3 size={14} /> {record.stats.activeDays} active days in the last year</span></div>
          <div className="public-profile-activity" aria-label="Recent public study activity">
            {days.map((day) => <span key={day.key} className={`activity-level-${Math.min(day.count, 4)}`} title={`${day.key}: ${day.count} completed sessions`} />)}
          </div>
        </section>
        <section className="public-profile-section">
          <div className="public-profile-section-heading"><div><span className="eyebrow">MILESTONES</span><h2>Achievements</h2></div><span><Award size={14} /> {achievements.length} earned</span></div>
          {achievements.length
            ? <div className="public-profile-achievements">{achievements.map((achievement) => <span key={achievement.key}><Award size={16} /> {achievement.key.replaceAll('-', ' ')}</span>)}</div>
            : <p className="public-profile-muted">Milestones will appear here as they are earned.</p>}
        </section>
        <div className="public-profile-lists">
          <ProfilePeople title="Followers" people={record.followers} />
          <ProfilePeople title="Following" people={record.followingPeople} />
        </div>
        <a className="public-profile-return" href="/"><span>Keep building your own study rhythm</span><ArrowRight size={16} /></a>
      </>}
  </main>
}
