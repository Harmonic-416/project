// @vitest-environment jsdom
import { createHash } from 'node:crypto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SongRehearsals from '../src/tabs/shared/SongRehearsals.jsx'

const rows = vi.hoisted(() => ({ current: [] }))
vi.mock('../src/tabs/shared/songRehearsal.js', () => ({
  readRehearsalLink: () => null,
  // The list resolves; an opened rehearsal's details stay loading (not under test here).
  rehearsalRequest: (_supabase, name) => (name === 'list_song_rehearsals' ? Promise.resolve(rows.current) : new Promise(() => {})),
}))
vi.mock('@backend/attempts', () => ({
  attachRecording: vi.fn(), getSharedAttempt: vi.fn(), getSharedRecordingUrl: vi.fn(), saveAttempt: vi.fn(),
}))

const BECAUSE_BYTES = 'MThd because'
const print = (text) => createHash('sha256').update(text).digest('hex')
const MINE = print('my northern downpour file')
const BECAUSE = print(BECAUSE_BYTES)

const builtIns = [
  { id: 'because.mid', filename: 'because.mid', title: 'Because', url: '/midi-files/because.mid' },
  { id: 'ode-to-joy.musicxml', filename: 'ode-to-joy.musicxml', title: 'Ode To Joy', url: '/midi-files/ode-to-joy.musicxml' },
]
const accepted = (id, extra) => ({ id, status: 'accepted', creator_name: 'Eduardo', ...extra })

// Stands in for MySongs: one song of yours, with its rehearsal buttons.
const mySongs = ({ actionFor }) => (
  <ul aria-label="Your songs">
    <li>
      <button type="button">Northern Downpour Official</button>
      {actionFor(MINE)}
    </li>
  </ul>
)

beforeEach(() => {
  rows.current = [
    accepted('r-mine', { arrangement_key: `file:${MINE}`, source_fingerprint: MINE, song_title: 'Northern Downpour Official' }),
    accepted('r-ode', { arrangement_key: 'ode-to-joy', song_title: 'Ode to Joy' }),
    accepted('r-because', { arrangement_key: `file:${BECAUSE}`, source_fingerprint: BECAUSE, song_title: 'Because' }),
    accepted('r-catalog', { arrangement_key: 'catalog:00000000-0000-4000-8000-000000000099', song_title: 'Space Oddity' }),
    { id: 'r-pending', status: 'pending', arrangement_key: 'ode-to-joy', song_title: 'Ode to Joy', creator_name: 'Jamie' },
  ]
  vi.stubGlobal('fetch', vi.fn(async (url) => ({
    ok: true,
    arrayBuffer: async () => new TextEncoder().encode(url.endsWith('because.mid') ? BECAUSE_BYTES : 'other score').buffer,
  })))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// Enough of a Supabase client for an opened rehearsal to subscribe and ask
// for its details, which never arrive (the workspace itself isn't under test).
const pendingQuery = new Proxy({}, { get: (_target, key) => (key === 'then' ? () => {} : () => pendingQuery) })
const supabase = {
  channel: () => ({ on() { return this }, subscribe() { return this } }),
  removeChannel: () => {},
  from: () => pendingQuery,
  rpc: () => pendingQuery,
}

const songCard = (title) => screen.getByRole('button', { name: title }).closest('li')

it('shows each song once, with its shared rehearsals on its own card', async () => {
  render(
    <SongRehearsals supabase={supabase} userId="me" instrument="voice" songs={builtIns} onSelectSong={() => {}}
      renderMeta={() => null} attach claimed={[MINE]} leading={mySongs} />,
  )
  // Yours, by fingerprint; the built-in Ode to Joy by its key; Because by its file's fingerprint.
  expect(await within(songCard('Northern Downpour Official')).findByRole('button', { name: 'Shared rehearsal' })).toBeTruthy()
  expect(within(songCard('Ode To Joy')).getByRole('button', { name: 'Shared rehearsal' })).toBeTruthy()
  await waitFor(() => expect(within(songCard('Because')).getByRole('button', { name: 'Shared rehearsal' })).toBeTruthy())
  // No second card for any of them.
  expect(screen.getAllByRole('button', { name: /Northern Downpour/ })).toHaveLength(1)
  expect(screen.queryByRole('button', { name: /^Ode to Joy/ })).toBeNull()
  expect(screen.getAllByRole('button', { name: /^Because/ })).toHaveLength(1)
  // A rehearsal for a song in neither list keeps a card of its own; invitations stay listed.
  expect(screen.getByRole('button', { name: /Space Oddity/ })).toBeTruthy()
  expect(screen.getByText(/Ode to Joy · Jamie/)).toBeTruthy()
})

it('opens a rehearsal from its song’s card', async () => {
  render(
    <SongRehearsals supabase={supabase} userId="me" instrument="voice" songs={builtIns} onSelectSong={() => {}}
      renderMeta={() => null} attach claimed={[MINE]} leading={mySongs} />,
  )
  fireEvent.click(await within(songCard('Northern Downpour Official')).findByRole('button', { name: 'Shared rehearsal' }))
  // The workspace takes the library's place.
  expect(screen.queryByRole('list', { name: 'Your songs' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Because' })).toBeNull()
})

it('names who started each one when a song has several', async () => {
  rows.current = [
    accepted('r-1', { arrangement_key: 'ode-to-joy', creator_name: 'Eduardo' }),
    accepted('r-2', { arrangement_key: 'ode-to-joy', creator_name: 'Jamie' }),
  ]
  render(
    <SongRehearsals supabase={supabase} userId="me" instrument="voice" songs={builtIns} onSelectSong={() => {}} renderMeta={() => null} attach />,
  )
  const card = songCard('Ode To Joy')
  expect(await within(card).findByRole('button', { name: 'Shared rehearsal · Eduardo' })).toBeTruthy()
  expect(within(card).getByRole('button', { name: 'Shared rehearsal · Jamie' })).toBeTruthy()
})

it('keeps every rehearsal as a card of its own without `attach` (Guitar)', async () => {
  render(<SongRehearsals supabase={supabase} userId="me" instrument="guitar" songs={builtIns} onSelectSong={() => {}} renderMeta={() => null} />)
  expect(await screen.findByRole('button', { name: /Space Oddity/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /^Ode to Joy/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /Northern Downpour Official/ })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Shared rehearsal/ })).toBeNull()
})

it('shows a built-in song you also have as your own file once, as yours, with its rehearsals', async () => {
  rows.current = [accepted('r-because', { arrangement_key: `file:${BECAUSE}`, source_fingerprint: BECAUSE, song_title: 'Because' })]
  const myBecause = ({ actionFor }) => (
    <ul aria-label="Your songs">
      <li>
        <button type="button">My Because</button>
        {actionFor(BECAUSE)}
      </li>
    </ul>
  )
  render(
    <SongRehearsals supabase={supabase} userId="me" instrument="voice" songs={builtIns} onSelectSong={() => {}}
      renderMeta={() => null} attach claimed={[BECAUSE]} leading={myBecause} />,
  )
  expect(await within(songCard('My Because')).findByRole('button', { name: 'Shared rehearsal' })).toBeTruthy()
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Because' })).toBeNull())
  expect(screen.getByRole('button', { name: 'Ode To Joy' })).toBeTruthy()
})
