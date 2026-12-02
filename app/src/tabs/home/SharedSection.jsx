import { useState } from 'react'
import { markAttemptSeen } from '@backend/attempts'
import { supabase } from '../../lib/supabaseClient.js'
import AttemptThread from './AttemptThread.jsx'
import { Person } from './FriendsSection.jsx'
import { namesList, percent, songMeta, timeAgo } from './homeFormat.js'
import { CommentIcon } from './homeIcons.jsx'
import RehearsalOffer from '../shared/RehearsalOffer.jsx'
import { GuitarIcon, MicIcon } from '../../nav/TabIcons.jsx'

const INSTRUMENT = { guitar: 'Guitar', voice: 'Vocal' }

/** The instrument's picture in a tinted tile (teal for guitar, purple for vocal). */
function InstrumentArt({ instrument, size = 'small' }) {
  const Icon = instrument === 'voice' ? MicIcon : GuitarIcon
  return (
    <span className={`hp-art hp-art--${instrument === 'voice' ? 'vocal' : 'guitar'} hp-art--${size}`} aria-hidden="true">
      <Icon />
    </span>
  )
}

/** Attempts friends sent you: open them, and leave feedback. `limit`: only the newest few. */
export function InboxSection({ inbox, error, myId, limit = null, onOpenAttempt, onChanged }) {
  if (error) return <p className="home-tab__error">{error}</p>
  if (inbox === null) return <p className="home-tab__hint">Loading…</p>
  if (inbox.length === 0) {
    return <p className="home-tab__hint">Nothing yet. When a friend sends you an attempt, it shows up here.</p>
  }

  return (
    <ul className="home-attempts">
      {(limit === null ? inbox : inbox.slice(0, limit)).map((item) => (
        <AttemptItem
          key={item.attempt_id}
          title={item.song_title}
          instrument={item.instrument}
          meta={`${songMeta(item.instrument, item.part_name)} • ${percent(item.accuracy)} • ${timeAgo(item.sent_at)}`}
          header={<Person person={{ display_name: item.sender_name, tag: item.sender_tag, avatar_url: item.sender_avatar_url }} detail={`sent ${timeAgo(item.sent_at)}`} size={32} />}
          isNew={!item.seen_at}
          commentCount={item.comment_count}
          attemptId={item.attempt_id}
          myId={myId}
          isOwner={false}
          openLabel={item.has_recording ? 'Open + listen' : 'Open'}
          onOpen={async () => {
            if (!item.seen_at) await markAttemptSeen(supabase, item.attempt_id).catch(() => {})
            onOpenAttempt({ id: item.attempt_id, instrument: item.instrument })
          }}
          onThreadOpened={async () => {
            if (item.seen_at) return
            await markAttemptSeen(supabase, item.attempt_id).catch(() => {})
            onChanged()
          }}
          onChanged={onChanged}
          rehearsalOffer={item.has_recording && <RehearsalOffer supabase={supabase} attemptId={item.attempt_id} instrument={item.instrument} />}
        />
      ))}
    </ul>
  )
}

/** Attempts you sent: who has seen them, and what they said. `limit`: only the newest few. */
export function SentSection({ sent, error, friends, myId, limit = null, onOpenAttempt }) {
  if (error) return <p className="home-tab__error">{error}</p>
  if (sent === null) return <p className="home-tab__hint">Loading…</p>
  if (sent.length === 0) {
    return (
      <p className="home-tab__hint">
        After an attempt in Guitar (Trouble spots) or Vocal (record), press <strong>Send to friends</strong> to get feedback.
      </p>
    )
  }

  const nameOf = (id) => friends?.find((f) => f.user_id === id)?.display_name ?? null

  return (
    <ul className="home-attempts">
      {(limit === null ? sent : sent.slice(0, limit)).map((item) => {
        const seen = item.recipients.filter((r) => r.seen_at).length
        return (
          <AttemptItem
            key={item.attempt_id}
            title={item.song_title}
            instrument={item.instrument}
            meta={`${INSTRUMENT[item.instrument]} • ${percent(item.accuracy)} • ${timeAgo(item.created_at)}`}
            header={
              <p className="home-attempt__to">
                To {namesList(item.recipients.map((r) => nameOf(r.recipient_id)))}
                <small>
                  {' '}
                  · {seen === item.recipients.length ? 'seen' : `${seen} of ${item.recipients.length} seen`}
                </small>
              </p>
            }
            attemptId={item.attempt_id}
            myId={myId}
            isOwner
            openLabel="Open"
            onOpen={() => onOpenAttempt({ id: item.attempt_id, instrument: item.instrument })}
          />
        )
      })}
    </ul>
  )
}

function AttemptItem({ title, instrument, meta, header, isNew, commentCount, attemptId, myId, isOwner, openLabel, onOpen, onThreadOpened, onChanged, rehearsalOffer }) {
  const [threadOpen, setThreadOpen] = useState(false)

  return (
    <li className={`hp-activity ${isNew ? 'hp-activity--new' : ''}`}>
      <div className="home-attempt__top">
        {header}
        {isNew && <span className="home-badge">New</span>}
      </div>
      <div className="hp-activity__box">
        <InstrumentArt instrument={instrument} />
        <div className="hp-activity__body">
          <strong className="hp-activity__title">{title}</strong>
          <span className="hp-meta">{meta}</span>
          <div className="home-row">
            <button type="button" className="hp-button hp-button--small" onClick={onOpen}>
              {openLabel}
            </button>
            <button
              type="button"
              className="hp-link"
              aria-expanded={threadOpen}
              onClick={() => {
                setThreadOpen((open) => !open)
                if (!threadOpen) onThreadOpened?.()
              }}
            >
              <CommentIcon />
              {threadOpen ? 'Hide comments' : commentCount ? `Comments (${commentCount})` : 'Comments'}
            </button>
          </div>
        </div>
      </div>
      {rehearsalOffer}
      {threadOpen && <AttemptThread attemptId={attemptId} myId={myId} isOwner={isOwner} onChanged={onChanged} />}
    </li>
  )
}
