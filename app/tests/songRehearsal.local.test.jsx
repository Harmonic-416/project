// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { Blob as NodeBlob } from 'node:buffer'
import { createClient } from '@supabase/supabase-js'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import AttemptShare from '../src/tabs/vocal/components/AttemptShare.jsx'
import GuitarSongLibrary from '../src/tabs/guitar/song/GuitarSongLibrary.jsx'
import VocalTab from '../src/tabs/vocal/VocalTab.jsx'
import { InboxSection } from '../src/tabs/home/SharedSection.jsx'

const clients = vi.hoisted(() => ({ vocal: null }))
vi.mock('../src/lib/supabaseClient.js', () => ({
  supabase: new Proxy({}, {
    get(_target, name) {
      const value = clients.vocal?.[name]
      return typeof value === 'function' ? value.bind(clients.vocal) : value
    },
  }),
  isCloudConfigured: true,
}))
vi.mock('../src/ui/MySongs.jsx', () => ({ default: () => null }))
vi.mock('../src/tabs/guitar/song/MyTranscriptions.jsx', () => ({ default: () => null }))
vi.mock('tone', async (importOriginal) => ({
  ...await importOriginal(),
  Transport: { bpm: { value: 120 }, PPQ: 192, stop: () => {} },
}))
vi.mock('../src/tabs/shared/rehearsalGuide.js', async (importOriginal) => ({
  ...await importOriginal(),
  recordRehearsalGuide: async (_signal, onRecording) => {
    onRecording()
    return {
      blob: new NodeBlob(['local guide recording fixture'], { type: 'audio/webm' }),
      timing: [[2.5, 0], [21.7, 19.2]],
    }
  },
}))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const readConfig = () => JSON.parse(readFileSync(process.env.HARMONIC_TEST_STATUS, 'utf8').match(/\{[\s\S]*\}/)[0])
const must = async (pending) => {
  const { data, error } = await pending
  if (error) throw new Error(error.message)
  return data
}

// Storage and account authorization are real. The test clock lets the DOM
// assertions inspect precisely what is scheduled without a sound device.
function playbackClock() {
  const contexts = []
  vi.stubGlobal('AudioContext', class {
    currentTime = 0
    destination = {}
    starts = []
    gains = []
    stops = 0

    constructor() { contexts.push(this) }
    async resume() {}
    async close() {}
    async decodeAudioData(bytes) {
      if (new TextDecoder().decode(bytes) === 'unavailable fixture') throw new Error('Invalid audio')
      return { duration: 23 }
    }
    createGain() {
      const gain = { value: 0, cancelScheduledValues() {}, setTargetAtTime(value) { this.value = value } }
      this.gains.push(gain)
      return { gain, connect() {}, disconnect() {} }
    }
    createBufferSource() {
      return {
        connect() {},
        disconnect() {},
        start: (...args) => this.starts.push(args),
        stop: () => { this.stops += 1 },
      }
    }
  })
  return contexts
}

// Point HARMONIC_TEST_STATUS at local `supabase status -o json` output from a disposable stack.
it.skipIf(!process.env.HARMONIC_TEST_STATUS && !process.env.HARMONIC_REQUIRE_REHEARSAL_TEST)('shares, contributes, and rehearses with one vocalist and two guitarists', async () => {
  const config = readConfig()
  URL.createObjectURL = vi.fn(() => 'blob:guide-recording')
  URL.revokeObjectURL = vi.fn()
  expect(new URL(config.API_URL).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/)
  let failRequest
  const make = (key) => createClient(config.API_URL, key, {
    global: {
      fetch: (url, options) => {
        if (failRequest && String(url).includes(failRequest) && options?.method === 'POST') {
          return Promise.resolve(new Response(JSON.stringify({ message: 'Simulated connection failure' }), {
            status: 400, headers: { 'Content-Type': 'application/json' },
          }))
        }
        return fetch(url, options)
      },
    },
    auth: { persistSession: false, autoRefreshToken: false, storageKey: 'rehearsal-' + randomUUID() },
  })
  const admin = make(config.SERVICE_ROLE_KEY || config.SECRET_KEY)
  async function musician(name) {
    const email = randomUUID() + '@example.com', password = randomUUID()
    const { user } = await must(admin.auth.admin.createUser({ email, password, email_confirm: true }))
    await must(admin.from('profiles').update({ display_name: name }).eq('id', user.id))
    const client = make(config.ANON_KEY || config.PUBLISHABLE_KEY)
    await must(client.auth.signInWithPassword({ email, password }))
    return { client, user }
  }
  const guitar = await musician('Guitarist')
  const vocal = await musician('Vocalist')
  const second = await musician('Second guitarist')
  clients.vocal = vocal.client
  await must(admin.from('friendship').insert({ requester_id: guitar.user.id, addressee_id: vocal.user.id, status: 'accepted' }))
  await must(admin.from('friendship').insert({ requester_id: guitar.user.id, addressee_id: second.user.id, status: 'accepted' }))
  const guitarHash = createHash('sha256').update(readFileSync('public/guitar-songs/ode-to-joy.musicxml')).digest('hex')
  const vocalHash = createHash('sha256').update(readFileSync('public/midi-files/ode-to-joy.musicxml')).digest('hex')
  async function take(owner, instrument, fingerprint, details = {}, contents = 'storage fixture') {
    const id = randomUUID(), path = owner.user.id + '/' + id + '.webm'
    await must(owner.client.storage.from('recordings').upload(path, Buffer.from(contents), { contentType: 'audio/webm' }))
    return must(owner.client.from('shared_attempt').insert({
      id, instrument, user_id: owner.user.id, song_title: 'Ode to Joy', song_fingerprint: fingerprint,
      samples: [], accuracy: 100, recording_path: path, link_shared: false, ...details,
    }).select().single())
  }
  const origin = await take(guitar, 'guitar', guitarHash, {
    mode: 'trouble', full_run: true, timing: [[0.237, 0], [8.237, 8], [19.437, 19.2]],
  })
  const paused = await take(guitar, 'guitar', guitarHash, {
    mode: 'trouble', full_run: true, timing: [[0.237, 0], [8.237, 8], [8.837, 8], [20.037, 19.2]],
  })
  const slower = await take(guitar, 'guitar', guitarHash, {
    mode: 'trouble', full_run: true, timing: [[0.237, 0], [22.837, 19.2]],
  })
  const partial = await take(guitar, 'guitar', guitarHash, {
    mode: 'trouble', full_run: true, timing: [[0.237, 0], [8.237, 8]],
  })
  const unrelated = await take(vocal, 'voice', 'a'.repeat(64))
  const share = async (inviteSecond = false) => {
    const view = render(<AttemptShare supabase={guitar.client} attempt={origin} />)
    fireEvent.click(screen.getByRole('button', { name: 'Send to friends' }))
    const picker = screen.getByRole('group', { name: 'Send to friends' })
    fireEvent.click(await within(picker).findByRole('checkbox', { name: /Vocalist/ }))
    if (inviteSecond) fireEvent.click(within(picker).getByRole('checkbox', { name: /Second guitarist/ }))
    fireEvent.click(within(picker).getByRole('button', { name: inviteSecond ? 'Send to 2 friends' : 'Send', exact: true }))
    await screen.findByText(/Sent to .*Vocalist/)
    return view
  }
  let shareView = await share()
  expect(await must(guitar.client.rpc('song_rehearsal_offer', { source_attempt: origin.id, recipients: [vocal.user.id] }))).toBeNull()
  expect(screen.queryByRole('button', { name: 'Invite to shared rehearsal' })).toBeNull()
  shareView.unmount()

  const singing = await take(vocal, 'voice', vocalHash)
  shareView = await share(true)
  expect(screen.queryByRole('button', { name: /shared rehearsal/i })).toBeNull()
  shareView.unmount()
  // Existing invitation-based rehearsals remain usable.
  await must(guitar.client.rpc('start_song_rehearsal', {
    request: randomUUID(), source_attempt: origin.id, recipients: [vocal.user.id, second.user.id],
  }))

  const vocalSongs = () => render(<VocalTab auth={{ user: vocal.user, configured: true }} />)
  let vocalView = vocalSongs()
  fireEvent.click(await screen.findByRole('button', { name: 'Accept invitation' }))
  const takeSelect = await screen.findByRole('combobox', { name: 'Your saved take' })
  expect([...takeSelect.options].map((option) => option.value)).toEqual(['', singing.id])
  const [version] = await must(vocal.client.rpc('list_song_rehearsals'))
  expect(await must(second.client.rpc('list_song_rehearsal_tracks', { rehearsal: version.id }))).toEqual([])
  expect(screen.getByText('1 pending invitation')).toBeTruthy()
  const mismatch = await vocal.client.rpc('add_song_rehearsal_take', { rehearsal: version.id, attempt: unrelated.id, label: 'Wrong take' })
  expect(mismatch.error?.code).toBe('42501')
  fireEvent.change(takeSelect, { target: { value: singing.id } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Your part label' }), { target: { value: 'Lead vocals' } })
  expect(screen.getByRole('button', { name: 'Contribute take' }).disabled).toBe(true)
  expect((await vocal.client.rpc('add_song_rehearsal_take', { rehearsal: version.id, attempt: singing.id, label: 'Lead vocals' })).error?.code).toBe('22023')
  fireEvent.click(screen.getByRole('button', { name: 'Record with guide' }))
  await screen.findByLabelText('Preview your recording')
  expect(await must(vocal.client.from('shared_attempt').select('id').eq('rehearsal_guide', 'ode-to-joy:100:v1'))).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Discard recording' }))
  expect(await must(vocal.client.rpc('list_song_rehearsal_tracks', { rehearsal: version.id }))).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Record with guide' }))
  await screen.findByLabelText('Preview your recording')
  failRequest = '/storage/v1/object/recordings/'
  fireEvent.click(screen.getByRole('button', { name: 'Contribute take' }))
  await screen.findByText(/Uploading recording failed/)
  expect(screen.getByLabelText('Preview your recording')).toBeTruthy()
  const [pendingTake] = await must(vocal.client.from('shared_attempt').select('id,recording_path').eq('rehearsal_guide', 'ode-to-joy:100:v1'))
  expect(pendingTake.recording_path).toBeNull()

  failRequest = '/rpc/add_song_rehearsal_take'
  fireEvent.click(screen.getByRole('button', { name: 'Contribute take' }))
  await screen.findByText(/Contributing take failed/)
  expect(screen.getByLabelText('Preview your recording')).toBeTruthy()
  const uploaded = await must(vocal.client.from('shared_attempt').select('id,recording_path').eq('rehearsal_guide', 'ode-to-joy:100:v1'))
  expect(uploaded).toEqual([{ id: pendingTake.id, recording_path: expect.any(String) }])

  failRequest = '/storage/v1/object/recordings/'
  fireEvent.click(screen.getByRole('button', { name: 'Contribute take' }))
  await screen.findByText('Lead vocals · Vocalist')
  failRequest = undefined
  const [guideTake] = await must(vocal.client.from('shared_attempt').select('recording_path,timing').eq('rehearsal_guide', 'ode-to-joy:100:v1'))
  expect(guideTake.timing).toEqual([[2.5, 0], [21.7, 19.2]])
  const { signedUrl } = await must(vocal.client.storage.from('recordings').createSignedUrl(guideTake.recording_path, 30))
  expect(await (await fetch(signedUrl)).text()).toBe('local guide recording fixture')
  expect(await must(second.client.rpc('list_song_rehearsal_tracks', { rehearsal: version.id }))).toEqual([])
  expect((await second.client.storage.from('recordings').createSignedUrl(guideTake.recording_path, 30)).error).toBeTruthy()
  vocalView.unmount()

  vocalView = vocalSongs()
  fireEvent.click(await screen.findByRole('button', { name: 'Ode to Joy Shared rehearsal' }))
  await screen.findByText('Lead vocals · Vocalist')
  vocalView.unmount()

  const guitarSongs = (owner) => render(<GuitarSongLibrary browse="library" draftLibrary={{}} drafts={[]} supabase={owner.client} userId={owner.user.id} />)
  const guitarView = guitarSongs(guitar)
  fireEvent.click(await screen.findByRole('button', { name: 'Ode to Joy Shared rehearsal' }))
  await waitFor(() => expect(screen.getByText('Lead vocals · Vocalist')).toBeTruthy())
  const guitarSelect = screen.getByRole('combobox', { name: 'Your saved take' })
  for (const incompatible of [paused, slower]) {
    fireEvent.change(guitarSelect, { target: { value: incompatible.id } })
    expect(screen.getByText(/changes speed, pauses, or jumps/)).toBeTruthy()
    expect((await guitar.client.rpc('add_song_rehearsal_take', {
      rehearsal: version.id, attempt: incompatible.id, label: 'Guitar',
    })).error?.code).toBe('22023')
  }
  fireEvent.change(guitarSelect, { target: { value: partial.id } })
  expect(screen.getByText(/does not cover the full guide/)).toBeTruthy()
  fireEvent.change(guitarSelect, { target: { value: origin.id } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Your part label' }), { target: { value: 'Lead vocals' } })
  fireEvent.click(screen.getByRole('button', { name: 'Contribute take' }))
  await screen.findByText('Lead vocals · Guitarist')
  expect(screen.getByText('Lead vocals · Vocalist')).toBeTruthy()
  expect((await must(guitar.client.rpc('list_song_rehearsals')))[0].id).toBe(version.id)

  const secondTake = await take(second, 'guitar', guitarHash, {
    mode: 'trouble', full_run: true, timing: [[0.4, 0], [19.6, 19.2]],
  })
  const replacement = await take(second, 'guitar', guitarHash, {
    mode: 'trouble', full_run: true, timing: [[0.6, 0], [19.8, 19.2]],
  })
  const secondView = guitarSongs(second)
  const secondPage = within(secondView.container)
  fireEvent.click(await secondPage.findByRole('button', { name: 'Accept invitation' }))
  expect((await secondPage.findByRole('button', { name: 'Practice without my part' })).disabled).toBe(true)
  fireEvent.change(await secondPage.findByRole('combobox', { name: 'Your saved take' }), { target: { value: secondTake.id } })
  fireEvent.change(secondPage.getByRole('textbox', { name: 'Your part label' }), { target: { value: 'Rhythm guitar' } })
  fireEvent.click(secondPage.getByRole('button', { name: 'Contribute take' }))
  await secondPage.findByText('Rhythm guitar · Second guitarist')

  const guitarPage = within(guitarView.container)
  await guitarPage.findByText('Rhythm guitar · Second guitarist', {}, { timeout: 5000 })
  vocalView = vocalSongs()
  const vocalPage = within(vocalView.container)
  fireEvent.click(await vocalPage.findByRole('button', { name: 'Ode to Joy Shared rehearsal' }))
  await vocalPage.findByText('Rhythm guitar · Second guitarist')

  const tracks = await must(guitar.client.rpc('list_song_rehearsal_tracks', { rehearsal: version.id }))
  const owners = [guitar, vocal, second]
  const offsets = [0.237, 2.5, 0.4]
  for (const [index, owner] of owners.entries()) {
    expect(tracks.find((track) => track.user_id === owner.user.id).recording_offset).toBeCloseTo(offsets[index], 6)
  }
  const contexts = playbackClock()
  const pages = [guitarPage, vocalPage, secondPage]
  const muteName = 'Practice without my part'
  for (const [index, page] of pages.entries()) {
    fireEvent.click(page.getByRole('button', { name: 'Play mix' }))
    await page.findByRole('button', { name: 'Pause mix' })
    const clock = contexts[index]
    expect(clock.starts).toHaveLength(3)
    expect(new Set(clock.starts.map(([at]) => at)).size).toBe(1)
    fireEvent.change(page.getByRole('slider', { name: 'Rehearsal position' }), { target: { value: '7' } })
    expect(clock.starts.slice(3).map(([, offset]) => offset)).toEqual(tracks.map((track) => 7 + track.recording_offset))
    expect(clock.stops).toBe(3)
    const mute = page.getByRole('button', { name: muteName })
    expect(mute.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(mute)
    const ownIndex = tracks.findIndex((track) => track.user_id === owners[index].user.id)
    expect(clock.gains.map((gain) => gain.value)).toEqual(tracks.map((_, i) => i === ownIndex ? 0 : 0.85 / 3))
    expect(clock.starts).toHaveLength(6)
    expect(page.getByRole('slider').value).toBe('7')
    fireEvent.click(page.getByRole('button', { name: 'Pause mix' }))
    expect(clock.stops).toBe(6)
    fireEvent.click(mute)
    expect(clock.gains.every((gain) => gain.value === 0.85 / 3)).toBe(true)
  }
  fireEvent.click(guitarPage.getByRole('button', { name: muteName }))
  expect(vocalPage.getByRole('button', { name: muteName }).getAttribute('aria-pressed')).toBe('false')
  expect(contexts[1].gains.every((gain) => gain.value === 0.85 / 3)).toBe(true)

  const vocalShare = render(<AttemptShare supabase={vocal.client} attempt={singing} />)
  const sharePage = within(vocalShare.container)
  fireEvent.click(sharePage.getByRole('button', { name: 'Send to friends' }))
  fireEvent.click(await sharePage.findByRole('checkbox', { name: /Guitarist/ }))
  fireEvent.click(sharePage.getByRole('button', { name: 'Send', exact: true }))
  await sharePage.findByText(/Sent to Guitarist/)
  expect((await must(guitar.client.rpc('get_shared_attempt', { attempt_id: singing.id })))[0].id).toBe(singing.id)
  vocalShare.unmount()

  // Both views stay mounted. Changing the recording with the same part label
  // must also invalidate the listener's already-loaded playback transport.
  fireEvent.change(secondPage.getByRole('combobox', { name: 'Your saved take' }), { target: { value: replacement.id } })
  failRequest = '/rpc/add_song_rehearsal_take'
  fireEvent.click(secondPage.getByRole('button', { name: 'Contribute take' }))
  await secondPage.findByText(/Contributing take failed/)
  const stillPlaying = await must(guitar.client.rpc('list_song_rehearsal_tracks', { rehearsal: version.id }))
  expect(stillPlaying.find((track) => track.user_id === second.user.id).attempt_id).toBe(secondTake.id)
  expect(guitarPage.getByRole('slider').disabled).toBe(false)
  failRequest = undefined
  fireEvent.click(secondPage.getByRole('button', { name: 'Contribute take' }))
  await waitFor(() => expect(guitarPage.getByRole('slider').disabled).toBe(true), { timeout: 5000 })
  fireEvent.click(guitarPage.getByRole('button', { name: 'Play mix' }))
  await guitarPage.findByRole('button', { name: 'Pause mix' })
  expect(contexts.at(-1).starts.map(([, offset]) => offset)).toContain(0.6)
  const damaged = await take(second, 'guitar', guitarHash, {
    mode: 'trouble', full_run: true, timing: [[0.4, 0], [19.6, 19.2]],
  }, 'unavailable fixture')
  await must(second.client.rpc('add_song_rehearsal_take', { rehearsal: version.id, attempt: damaged.id, label: 'Rhythm guitar' }))
  fireEvent.click(guitarPage.getByRole('button', { name: 'Refresh takes' }))
  fireEvent.click(await guitarPage.findByRole('button', { name: 'Play mix' }))
  expect(await guitarPage.findByText(/Unavailable in this mix: Rhythm guitar/)).toBeTruthy()
  expect(contexts.at(-1).starts).toHaveLength(2)

  fireEvent.click(secondPage.getByRole('button', { name: 'Withdraw my take' }))
  await secondPage.findByText('Take withdrawn.')
  fireEvent.click(guitarPage.getByRole('button', { name: 'Refresh takes' }))
  await guitarPage.findByText('Lead vocals · Vocalist')
  expect(guitarPage.queryByText('Rhythm guitar · Second guitarist')).toBeNull()
  expect(await must(second.client.rpc('song_rehearsal_recording_path', { rehearsal: version.id, contributor: second.user.id }))).toBeNull()

  cleanup()
  const anotherScore = 'b'.repeat(64)
  const sentRun = await take(guitar, 'guitar', anotherScore, {
    song_title: 'Another song', mode: 'trouble', full_run: true, timing: [[0.2, 0], [10.45, 10.25]],
  })
  await must(guitar.client.rpc('send_attempt_to_friends', { attempt: sentRun.id, friend_ids: [vocal.user.id] }))
  expect((await must(vocal.client.rpc('received_rehearsal_candidate', { source_attempt: sentRun.id })))[0].own_attempt).toBeNull()
  const ownRun = await take(vocal, 'voice', anotherScore, {
    song_title: 'Another song', mode: 'trouble', full_run: true, timing: [[0.3, 0], [10.55, 10.25]],
  })
  expect(await must(second.client.rpc('received_rehearsal_candidate', { source_attempt: sentRun.id }))).toEqual([])
  const inbox = (await must(vocal.client.rpc('list_attempts_shared_with_me'))).filter((item) => item.attempt_id === sentRun.id)
  const inboxView = () => render(<InboxSection inbox={inbox} myId={vocal.user.id} onOpenAttempt={() => {}} onChanged={() => {}} />)
  const inboxPanel = inboxView()
  const convert = await screen.findByRole('button', { name: 'Convert to shared attempt' })
  expect((await must(vocal.client.rpc('list_song_rehearsals'))).some((rehearsal) => rehearsal.song_title === 'Another song')).toBe(false)
  fireEvent.click(convert)
  await screen.findByText(/Another song · Shared rehearsal is available/)
  const rehearsalLink = new URL(screen.getByRole('link', { name: 'Open shared rehearsal' }).href)
  inboxPanel.unmount()
  const received = (await must(vocal.client.rpc('list_song_rehearsals'))).find((rehearsal) => rehearsal.song_title === 'Another song')
  expect(rehearsalLink.searchParams.get('rehearsal')).toBe(received.id)
  expect(received.arrangement_duration).toBe(10.25)
  expect(await must(vocal.client.rpc('start_received_song_rehearsal', { source_attempt: sentRun.id }))).toBe(received.id)
  expect((await must(guitar.client.rpc('list_song_rehearsals'))).some((rehearsal) => rehearsal.id === received.id)).toBe(true)
  for (const owner of [guitar, vocal]) {
    const contributions = await must(owner.client.rpc('list_song_rehearsal_tracks', { rehearsal: received.id }))
    expect(contributions.map((item) => item.attempt_id).sort()).toEqual([sentRun.id, ownRun.id].sort())
    expect(contributions.every((item) => item.recording_path)).toBe(true)
    const view = owner === guitar ? guitarSongs(owner) : vocalSongs()
    fireEvent.click(await within(view.container).findByRole('button', { name: 'Another song Shared rehearsal' }))
    expect(await within(view.container).findByText('Vocals · Vocalist')).toBeTruthy()
    view.unmount()
  }

  const olderScore = 'c'.repeat(64)
  const oldRun = await take(guitar, 'guitar', olderScore, { song_title: 'Old recording' })
  await take(vocal, 'voice', olderScore, { song_title: 'Old recording' })
  await must(guitar.client.rpc('send_attempt_to_friends', { attempt: oldRun.id, friend_ids: [vocal.user.id] }))
  const recovered = await must(vocal.client.rpc('start_received_song_rehearsal', { source_attempt: oldRun.id }))
  expect(await must(vocal.client.rpc('list_song_rehearsal_tracks', { rehearsal: recovered }))).toEqual([])
  const timed = await take(vocal, 'voice', olderScore, {
    song_title: 'Old recording', full_run: true, timing: [[0.3, 0], [10.55, 10.25]],
  })
  await must(vocal.client.rpc('add_song_rehearsal_take', { rehearsal: recovered, attempt: timed.id, label: 'Voice' }))
  expect((await must(guitar.client.rpc('list_song_rehearsals'))).find((item) => item.id === recovered).arrangement_duration).toBe(10.25)

  // A fresh vocal guide take inherits the guitar score's fingerprint.
  const waitScore = guitarHash
  const waitRun = await take(guitar, 'guitar', waitScore, {
    song_title: 'Wait song', mode: 'wait', timing: [[0.1, 0], [1.2, 0], [3.5, 3]],
  })
  await take(vocal, 'voice', waitScore, { mode: 'wait', created_at: '2025-01-01' })
  const newestWait = await take(vocal, 'voice', waitScore, { mode: 'wait', created_at: '2025-02-01' })
  await take(vocal, 'voice', waitScore, { mode: 'trouble', created_at: '2025-03-01' })
  await must(guitar.client.rpc('send_attempt_to_friends', { attempt: waitRun.id, friend_ids: [vocal.user.id] }))
  const [waitCandidate] = await must(vocal.client.rpc('received_rehearsal_candidate', { source_attempt: waitRun.id }))
  expect(waitCandidate.own_attempt).toBe(newestWait.id)
  const waitRehearsal = await must(vocal.client.rpc('start_received_song_rehearsal', { source_attempt: waitRun.id }))
  expect((await must(vocal.client.rpc('list_song_rehearsals'))).find((item) => item.id === waitRehearsal).preferred_attempt_id).toBe(newestWait.id)
  const waitView = vocalSongs()
  const waitPage = within(waitView.container)
  const waitCard = await waitPage.findByRole('button', { name: 'Wait song Shared rehearsal' })
  expect(waitCard.closest('.song-library--covers')).toBeTruthy()
  fireEvent.click(waitCard)
  expect((await waitPage.findByRole('combobox', { name: 'Your saved take' })).value).toBe(newestWait.id)
  fireEvent.click(waitPage.getByRole('button', { name: 'Record with guide' }))
  await waitPage.findByLabelText('Preview your recording')
  fireEvent.change(waitPage.getByRole('textbox', { name: 'Your part label' }), { target: { value: 'Fresh vocals' } })
  fireEvent.click(waitPage.getByRole('button', { name: 'Contribute take' }))
  await waitPage.findByText('Fresh vocals · Vocalist')
  waitView.unmount()
  const waitTracks = await must(vocal.client.rpc('list_song_rehearsal_tracks', { rehearsal: waitRehearsal }))
  const rawGuide = waitTracks.find((track) => track.user_id === guitar.user.id)
  expect(rawGuide.attempt_id).toBe(waitRun.id)
  expect(rawGuide.recording_offset).toBe(0)
  expect(waitTracks.every((track) => track.recording_path)).toBe(true)
}, 30000)
