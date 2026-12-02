import VocalPassagePicker from './components/VocalPassagePicker.jsx'
import SavedSectionChips from './components/SavedSectionChips.jsx'
import { passageNotes, vocalPassage } from './practice/vocalPassage.js'
import { dragBars, selectionLabel, tapBar } from './practice/barSelection.js'
import PracticeSectionLibrary from '../../ui/PracticeSectionLibrary.jsx'
import { useSectionLibrary } from '../shared/useSectionLibrary.js'
import { findSection, sectionsForSong, spotNote, spotScore } from '../shared/sectionLibrary.js'
import { midiToNoteName } from './audio/pitchDetector.js'
import TipAnchor from '../../ui/onboarding/Tip.jsx'
import { useOnboardingBusy, usePracticeOnboarding } from '../../ui/onboarding/useOnboarding.js'
import SongQuickAction from '../../ui/SongQuickAction.jsx'
import { BookOpen, CalendarDays, Library, Mic, Music, PenLine, Repeat, Search, Settings, Sparkles, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './theme/vocalTheme.css'
import './theme/motion.css'
import './VocalTab.css'
import SongCardMeta from './components/SongCardMeta.jsx'
import OnlineSongs from './components/OnlineSongs.jsx'
import SongRehearsals from '../shared/SongRehearsals.jsx'
import NotationUploader from './components/NotationUploader.jsx'
import SheetMusicViewer from './components/SheetMusicViewer.jsx'
import PlaybackControls from './components/PlaybackControls.jsx'
import PartTabs from './components/PartTabs.jsx'
import AccompanimentToggle from './components/AccompanimentToggle.jsx'
import SolfegeToggle from './components/SolfegeToggle.jsx'
import NoteCueToggle from './components/NoteCueToggle.jsx'
import { useNoteCue } from './components/noteCue.js'
import WaitModePlayer from './components/WaitModePlayer.jsx'
import TroubleSpotsPlayer from './components/TroubleSpotsPlayer.jsx'
import ExportButtons from './components/ExportButtons.jsx'
import TransposeControl from './components/TransposeControl.jsx'
import KeySuggestion from './components/KeySuggestion.jsx'
import RecordPanel from './components/RecordPanel.jsx'
import './components/PitchMeter.css'
import ArrangePanel from './components/ArrangePanel.jsx'
import PracticeSessions from './components/PracticeSessions.jsx'
import PracticeHeaderControls from '../shared/PracticeHeaderControls.jsx'
import { useVocalProgress } from './feedback/useProgress.js'
import { currentStreak, practisedToday } from './feedback/progress.js'
import Sheet from './ui/Sheet.jsx'
import Menu from './ui/Menu.jsx'
import VocalLearn from './learn/VocalLearn.jsx'
import AccountChip from '../../auth/AccountChip.jsx'
import { usePracticeSession } from './practice/usePracticeSession.js'
import MetronomeControl from '../../audio/metronome/MetronomeControl.jsx'
import { useMetronomeSettings } from '../../audio/metronome/useMetronomeSettings.js'
import TempoControl from '../../audio/tempo/TempoControl.jsx'
import { useSongTempo } from '../../audio/tempo/useSongTempo.js'
import SharedAttemptGate from './components/SharedAttemptGate.jsx'
import SharedAttemptPanel from './components/SharedAttemptPanel.jsx'
import { NOTATION_ACCEPT, loadNotation, titleFromFilename } from './notation/loadNotation.js'
import { useMidiPlayback } from './playback/useMidiPlayback.js'
import { LISTEN_MIXES, melodyLine, mixSchedule, scheduleFor } from './practice/practiceLogic.js'
import { fromRemote, runsKey } from './practice/sessionRuns.js'
import { listPracticeRuns, savePracticeRun } from '@backend/practiceRuns'
import { extractPart, listParts, partOnTop } from './notation/partFilter.js'
import { loadSolfegeOn, saveSolfegeOn, withSolfege } from './notation/solfege.js'
import { songLibrary } from './songs/songLibrary.js'
import { fetchCatalogSong, fetchCloudNotation } from './songs/cloudLibrary.js'
import { fingerprintBytes } from './share/sharedAttempt.js'
import { getSharedAttempt } from '@backend/attempts'
import { supabase } from '../../lib/supabaseClient.js'
import { loadMyFile, rememberMyFile } from '../home/myFiles.js'
import { fetchSongOfAttempt } from '../home/songSharing.js'
import MySongs from '../../ui/MySongs.jsx'
import { VOICINGS } from './arrange/arrange.js'
import { readPartNotes, songKey, transposeMusicXml } from './transpose/transposeXml.js'
import { useSongTranspose } from './transpose/useSongTranspose.js'
import { vocalScreen } from '../../usage/usageScreens.js'
import { useUsageScreen } from '../../usage/useUsage.js'

const FORMAT_LABEL = { midi: 'MIDI', musicxml: 'MusicXML', mxl: 'MXL', musescore: 'MuseScore' }
const NO_SCHEDULE = []
const NO_TIMESTAMPS = []
const NO_BEATS = []
const OTHER_PART_CLASS = 'practice-note--other-part'

// Each section has its own icon and accent colour (theme/vocalTheme.css).
const SECTIONS = [
  { id: 'songs', label: 'Songs', icon: Music }, // search, practice sessions, the song list and uploads
  // A course of songs, one per level, with the warm-ups, solfège, rhythm and
  // ear tests beside each as the way to get ready for it (learn/levels.js).
  { id: 'learn', label: 'Learn', icon: BookOpen },
  { id: 'compose', label: 'Compose', icon: PenLine }, // arrange a song for voices
]

// This tab covers notation (MIDI / MusicXML / MXL) -> sheet music -> synced
// playback, export, the online catalog (Supabase, via the shared backend
// layer), recording a sung attempt, and shared attempts. Your own files are
// kept on your device and, signed in, on your account, private to you
// (home/myFiles.js); the Songs page lists them under "My songs". A shared
// attempt names its song by catalog id or by the file's fingerprint, and a
// friend it is sent to gets the sender's file with it (home/songSharing.js).
//
// `sharedAttemptId` comes from a share link (App.jsx); `onSharedAttemptDone`
// tells App it has been opened or dismissed. `fileToOpenId` is a file from
// Home's "My files" (kept on this device, myFiles.js) to open straight away.
// `sessionsToOpen` ({ songId, songFingerprint, songTitle }, from Home's
// "Working on") opens the Practice sessions view for that song;
// `onSessionsOpened` tells App it has. `myFilesVersion` (useMyFilesSync)
// moves when the person's files changed, so "My songs" reads them again.
const renderSongMeta = (song) => <SongCardMeta song={song} />

function VocalTab({ auth, onNavigate, sharedAttemptId, onSharedAttemptDone, fileToOpenId, onFileOpened, sessionsToOpen, onSessionsOpened, myFilesVersion = 0, initialSection = 'songs', initialWarmUp = false }) {
  const { markActive } = usePracticeOnboarding()
  const [section, setSection] = useState(initialSection) // songs | learn | compose (the capsule bar)
  // Fingerprints of the songs listed under your own (MySongs), so a shared
  // rehearsal for one of them shows on its card rather than as another card.
  const [mySongIds, setMySongIds] = useState([])
  const [view, setView] = useState(sharedAttemptId ? 'shared' : 'library') // within Songs: library | search | shared | detail | sessions | sections
  // The song the sessions view is for ({ songId, fingerprint, title }), or null for every song.
  const [sessionsFor, setSessionsFor] = useState(null)
  // Where the sessions view goes back to: the library, or the open song.
  const [sessionsReturnTo, setSessionsReturnTo] = useState('library')
  // Where the practice library goes back to: the song list, or the open song.
  const [sectionsReturnTo, setSectionsReturnTo] = useState('library')
  // Where the back button goes: a cloud song opens from the search view, a
  // built-in song or an upload from the library view, and a level's song from
  // Learn (its level id kept in `learnLevel`, so Learn reopens on it).
  const [returnTo, setReturnTo] = useState('library')
  const [learnLevel, setLearnLevel] = useState(null)
  const [startOnWarmUp, setStartOnWarmUp] = useState(initialWarmUp)
  const [status, setStatus] = useState('idle') // idle | loading | ready | error
  const [error, setError] = useState(null)
  const [notation, setNotation] = useState(null) // { format, title, content, sourceBytes, fingerprint, catalogSongId, builtin }
  const [selection, setSelection] = useState(null)
  const [passageNotice, setPassageNotice] = useState(null)
  const reviewReturn = useRef(null)
  const [scoreModel, setScoreModel] = useState(null) // derived from the rendered score
  // A shared attempt being opened: { phase, attempt, error, pendingFile }, where
  // phase is signin | loading | need-file | mismatch | error | open.
  const [shared, setShared] = useState(null)
  // Vocal practises one way: sing along and get a score ('listen'). The Wait
  // for me and Trouble spots cards were taken off the song screen (Dec 2026);
  // their players stay shared with Guitar, and the 'wait' / 'trouble' paths
  // below are no longer reached from here.
  const [practiceMode, setPracticeMode] = useState('listen') // listen | wait | trouble (see practice/practiceLogic.js)
  const [practicePart, setPracticePart] = useState(undefined) // part id; undefined = the first part
  const [accompaniment, setAccompaniment] = useState('solo') // solo | lead | others | all (LISTEN_MIXES; Wait / Trouble read solo vs the rest)
  const [arrangement, setArrangement] = useState(null) // what the arranger did, for the song it just wrote (arrange/pipeline.js)
  const sheetMusicRef = useRef(null)
  // Element the live pitch meter portals into, beside the score (state so the portal re-renders when it mounts).
  const [meterSlot, setMeterSlot] = useState(null)
  const [actionSlot, setActionSlot] = useState(null) // the dock's spot for RecordPanel's Sing button
  const [settingsOpen, setSettingsOpen] = useState(false)
  const progress = useVocalProgress()
  const streak = currentStreak(progress)
  const streakLit = practisedToday(progress)
  const closeSettings = useCallback(() => setSettingsOpen(false), [])

  const beginLoad = useCallback(() => {
    setSection('songs')
    setView('detail')
    setStatus('loading')
    setError(null)
    setNotation(null)
    setScoreModel(null)
    setPracticePart(undefined)
    setArrangement(null)
  }, [])

  const fail = useCallback((err, fallback) => {
    console.error(err)
    setError(err?.message || fallback)
    setStatus('error')
  }, [])

  // `part` preselects a part and accompaniment (opening a shared attempt);
  // `builtin` marks a song that ships with the app.
  const loadFromArrayBuffer = useCallback(
    async (arrayBuffer, filename, { title, catalogSongId = null, builtin = false, part = null } = {}) => {
      beginLoad()
      try {
        const [loaded, fingerprint] = await Promise.all([
          loadNotation(arrayBuffer, filename, { title }),
          fingerprintBytes(arrayBuffer),
        ])
        if (part) {
          setPracticePart(part.id ?? undefined)
          setAccompaniment(part.withOthers ? 'all' : 'solo')
          setPracticeMode('listen')
        }
        setSelection((current) => current?.songKey === fingerprint || reviewReturn.current ? current : null)
        setPassageNotice(null)
        setNotation({ ...loaded, fingerprint, catalogSongId, builtin })
        setStatus('ready')
        return true
      } catch (err) {
        fail(err, 'Could not read that file.')
        return false
      }
    },
    [beginLoad, fail],
  )

  const handleSongSelected = useCallback(
    async (song, from = 'library') => {
      setReturnTo(from)
      beginLoad()
      try {
        const response = await fetch(song.url)
        if (!response.ok) throw new Error(`Could not load that song (HTTP ${response.status}).`)
        await loadFromArrayBuffer(await response.arrayBuffer(), song.filename, { builtin: true })
      } catch (err) {
        fail(err, 'Could not load that song.')
      }
    },
    [beginLoad, fail, loadFromArrayBuffer],
  )

  // A level's song, opened from Learn: it plays on the same song screen as
  // any other, and its back button leads back to that level.
  const openLevelSong = useCallback(
    (song, levelId) => {
      setLearnLevel(levelId)
      handleSongSelected(song, 'learn')
    },
    [handleSongSelected],
  )

  const handleCloudSongSelected = useCallback(
    async (item) => {
      setReturnTo('search')
      beginLoad()
      try {
        const bytes = await fetchCloudNotation(supabase, item.song)
        await loadFromArrayBuffer(bytes, `${item.title}.musicxml`, { title: item.title, catalogSongId: item.id })
      } catch (err) {
        fail(err, 'Could not load that song from the cloud.')
      }
    },
    [beginLoad, fail, loadFromArrayBuffer],
  )

  const handleFileSelected = useCallback(
    (file) => {
      setReturnTo('library')
      file.arrayBuffer().then(async (buf) => {
        // Listed on Home under "My files" once it opens (a file that can't be read isn't kept).
        if (!(await loadFromArrayBuffer(buf, file.name))) return
        fingerprintBytes(buf)
          .then((id) => rememberMyFile({ id, name: file.name, instrument: 'voice', bytes: buf }))
          .catch((err) => console.error(err))
      })
    },
    [loadFromArrayBuffer],
  )

  // A new arrangement (ArrangePanel): opened like an uploaded file, and kept
  // under Home's "My files" like one.
  const handleArranged = useCallback(
    async (result) => {
      const name = `${result.title} (${VOICINGS[result.voicing].label}).musicxml`
      const bytes = new TextEncoder().encode(result.musicXml).buffer
      fingerprintBytes(bytes)
        .then((id) => rememberMyFile({ id, name, instrument: 'voice', bytes }))
        .catch((err) => console.error(err))
      setReturnTo('library')
      await loadFromArrayBuffer(bytes, name, { title: result.title })
      setArrangement({
        voicing: VOICINGS[result.voicing].label,
        melodyPart: result.melodyPartName ?? result.parts?.[result.melodyPart]?.name,
        key: result.key.name,
        shift: result.shift,
        video: result.video,
        lyrics: result.lyricsSource ?? null,
      })
    },
    [loadFromArrayBuffer],
  )

  // One of "My songs" on the Songs page (ui/MySongs.jsx hands over the file).
  const openMySong = useCallback(
    async (file) => {
      setReturnTo('library')
      rememberMyFile(file).catch(() => {}) // moves it to the top of the list
      await loadFromArrayBuffer(file.bytes, file.name)
    },
    [loadFromArrayBuffer],
  )

  // A file picked from Home's "My files".
  useEffect(() => {
    if (!fileToOpenId) return undefined
    let cancelled = false
    loadMyFile(fileToOpenId)
      .then(async (file) => {
        if (cancelled) return
        onFileOpened?.()
        if (!file) throw new Error('That file isn’t on this device anymore.')
        setReturnTo('library')
        rememberMyFile(file).catch(() => {})
        await loadFromArrayBuffer(file.bytes, file.name)
      })
      .catch((err) => fail(err, 'Could not open that file.'))
    return () => {
      cancelled = true
    }
  }, [fileToOpenId, onFileOpened, loadFromArrayBuffer, fail])

  // Practice sessions for a song, from Home's "Working on". Deferred a
  // tick, like the other hand-offs from App, so it doesn't cascade renders.
  useEffect(() => {
    if (!sessionsToOpen) return undefined
    const id = setTimeout(() => {
      setSessionsFor({
        songId: sessionsToOpen.songId ?? null,
        fingerprint: sessionsToOpen.songFingerprint ?? null,
        title: sessionsToOpen.songTitle ?? '',
      })
      setSessionsReturnTo('library')
      setSection('songs')
      setView('sessions')
      onSessionsOpened?.()
    }, 0)
    return () => clearTimeout(id)
  }, [sessionsToOpen, onSessionsOpened])

  // ── Shared attempts ────────────────────────────────────────────────────
  // Another try opened from under an attempt (AttemptHistory): loaded like a share link.
  const [openTryId, setOpenTryId] = useState(null)
  const openShared = useCallback(
    async (attempt, bytes, filename, { title, builtin = false } = {}) => {
      setShared({ phase: 'open', attempt })
      setReturnTo('library')
      await loadFromArrayBuffer(bytes, filename, {
        title,
        builtin,
        catalogSongId: attempt.song_id,
        part: { id: attempt.part_id, withOthers: attempt.with_others },
      })
      setOpenTryId(null) // opened: a later share link or Open isn't shadowed by it
      onSharedAttemptDone?.()
    },
    [loadFromArrayBuffer, onSharedAttemptDone],
  )

  // Follow a share link once someone is signed in. Before that, the gate
  // shows a phase derived from auth (see sharedGate below).
  const userId = auth.user?.id ?? null
  // Saved practice sections, across songs (change: add-vocal-segment-library): on the account signed in, else this browser.
  const library = useSectionLibrary({ supabase, userId, instrument: 'voice' })
  const attemptToOpen = sharedAttemptId ?? openTryId
  useEffect(() => {
    if (!attemptToOpen || !userId || !supabase) return undefined
    let cancelled = false
    ;(async () => {
      try {
        const attempt = await getSharedAttempt(supabase, attemptToOpen)
        if (cancelled) return
        if (!attempt) throw new Error('This shared attempt doesn’t exist anymore.')
        if (attempt.song_id) {
          const song = await fetchCatalogSong(supabase, attempt.song_id)
          if (!song) throw new Error('The catalog song for this attempt is no longer available.')
          const bytes = await fetchCloudNotation(supabase, song)
          if (!cancelled) await openShared(attempt, bytes, `${song.title}.musicxml`, { title: song.title })
          return
        }
        // A built-in song both people have: find it by fingerprint.
        for (const song of songLibrary) {
          const response = await fetch(song.url)
          if (!response.ok) continue
          const bytes = await response.arrayBuffer()
          if ((await fingerprintBytes(bytes)) === attempt.song_fingerprint) {
            if (!cancelled) await openShared(attempt, bytes, song.filename, { builtin: true })
            return
          }
        }
        // A file of yours on this device (Home's "My files").
        const mine = await loadMyFile(attempt.song_fingerprint)
        if (mine) {
          if (!cancelled) await openShared(attempt, mine.bytes, mine.name)
          return
        }
        // The sender's own copy, kept on their account for the friends it was sent to;
        // it becomes one of this person's songs too.
        const theirs = await fetchSongOfAttempt(supabase, attempt)
        if (cancelled) return
        if (theirs) {
          await openShared(attempt, theirs.bytes, theirs.name)
          return
        }
        setShared({ phase: 'need-file', attempt })
      } catch (err) {
        console.error(err)
        if (!cancelled) setShared({ phase: 'error', error: err.message || 'Could not open this shared attempt.' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [attemptToOpen, userId, openShared])

  // Open another try at the song on screen (AttemptHistory's Open): the
  // score is already loaded, so only the attempt and its part change —
  // loading the same notation again would leave the viewer without a score.
  const openTry = useCallback(
    async (id) => {
      const current = shared?.attempt
      try {
        const attempt = await getSharedAttempt(supabase, id)
        if (!attempt) throw new Error('This attempt doesn’t exist anymore.')
        const sameSong =
          current &&
          (attempt.song_id ? attempt.song_id === current.song_id : attempt.song_fingerprint === current.song_fingerprint)
        if (!sameSong) {
          setOpenTryId(id)
          return
        }
        setPracticePart(attempt.part_id ?? undefined)
        setAccompaniment(attempt.with_others ? 'all' : 'solo')
        setShared({ phase: 'open', attempt })
      } catch (err) {
        console.error(err)
        setShared({ phase: 'error', error: err.message || 'Could not open this attempt.' })
      }
    },
    [shared],
  )

  const handleSharedFile = useCallback(
    async (file) => {
      const attempt = shared?.attempt
      if (!attempt) return
      const bytes = await file.arrayBuffer()
      if ((await fingerprintBytes(bytes)) === attempt.song_fingerprint) {
        await openShared(attempt, bytes, file.name)
      } else {
        setShared({ phase: 'mismatch', attempt, pendingFile: { bytes, name: file.name } })
      }
    },
    [openShared, shared],
  )

  const handleSharedOpenAnyway = useCallback(() => {
    if (shared?.pendingFile) openShared(shared.attempt, shared.pendingFile.bytes, shared.pendingFile.name)
  }, [openShared, shared])

  const closeShared = useCallback(() => {
    setShared(null)
    setOpenTryId(null)
    onSharedAttemptDone?.()
    const practice = reviewReturn.current
    reviewReturn.current = null
    if (practice) {
      setNotation(practice.notation)
      setScoreModel(null)
      setPracticePart(practice.practicePart)
      setPracticeMode(practice.practiceMode)
      setAccompaniment(practice.accompaniment)
      setReturnTo(practice.returnTo)
      setStatus('ready')
      setView('detail')
      return
    }
    setView('library')
    setStatus('idle')
    setError(null)
    setNotation(null)
    setScoreModel(null)
  }, [onSharedAttemptDone])

  const handleSheetReady = useCallback((model) => {
    setScoreModel(model)
    if (import.meta.env.DEV) window.__harmonic = { ...(window.__harmonic ?? {}), scoreModel: model }
  }, [])

  const handleSheetError = useCallback((err) => fail(err, 'Could not render that score.'), [fail])

  // With several parts the viewer gets a rearranged copy of the score: the
  // selected part alone (by myself), or every part with the selected one on
  // top (with all parts). Either way the practised part is the rendered
  // score's part 0, which is what melodyLine and RecordPanel follow.
  const parts = useMemo(() => (notation ? listParts(notation.content) : []), [notation])
  const multiPart = parts.length > 1
  const selectedPart = multiPart ? (parts.find((p) => p.id === practicePart) ?? parts[0]) : null
  const withOthers = multiPart && accompaniment !== 'solo'
  // The key (transpose/): the whole score moves, before a part is picked out
  // of it, so the viewer, playback, the cursor and pitch scoring — all read
  // off the rendered score — move together. Remembered per song. A shared
  // attempt was sung in the written key, so it is shown in that one.
  const [savedShift, setSavedShift] = useSongTranspose(notation?.fingerprint)
  const shift = shared?.phase === 'open' ? 0 : savedShift
  // MIDI files spell every black key as a sharp and often carry a wrong key
  // signature, so they are respelled in the key their notes are in.
  const keyInfo = useMemo(
    () => songKey(notation?.content, { trustSpelling: notation?.format !== 'midi' }),
    [notation],
  )
  const transposed = useMemo(() => {
    if (!notation) return null
    try {
      const midi = notation.format === 'midi'
      return transposeMusicXml(notation.content, shift, { respell: midi, keyFifths: midi ? keyInfo.fifths : null })
    } catch (err) {
      console.error(err)
      return notation.content
    }
  }, [notation, shift, keyInfo])
  const fitPartId = (selectedPart ?? parts[0])?.id ?? null
  const fitNotes = useMemo(() => readPartNotes(notation?.content, fitPartId), [notation, fitPartId])
  // What Export writes: what's on screen, in its key.
  const exportable = useMemo(
    () => (notation && shift ? { ...notation, format: 'musicxml', content: transposed } : notation),
    [notation, shift, transposed],
  )
  const partContent = useMemo(() => {
    if (!notation || !selectedPart) return transposed ?? undefined
    try {
      return withOthers ? partOnTop(transposed, selectedPart.id) : extractPart(transposed, selectedPart.id)
    } catch (err) {
      console.error(err)
      return transposed
    }
  }, [notation, transposed, selectedPart, withOthers])
  // Solfège: the same score with do re mi in place of its lyrics. MIDI files
  // spell every black key as a sharp, so their chromatic notes go by pitch.
  const [solfegeOn, setSolfegeOn] = useState(loadSolfegeOn)
  const [noteCue, setNoteCue] = useNoteCue()
  const solfege = useMemo(() => {
    if (!solfegeOn || !partContent) return null
    try {
      return withSolfege(partContent, { trustSpelling: notation.format !== 'midi' })
    } catch (err) {
      console.error(err)
      return null
    }
  }, [solfegeOn, partContent, notation])
  const viewerContent = solfege?.content ?? partContent

  const otherPartNotes = useMemo(
    () => (withOthers && scoreModel ? scoreModel.notes.filter((n) => n.partIndex !== 0) : null),
    [withOthers, scoreModel],
  )

  // What Play sounds like. Listen follows the part-mix ladder (yours only,
  // yours louder, the others only, everyone). Trouble spots with other
  // parts leaves yours for you to sing. (Wait for me doesn't use playback;
  // it holds the other parts' chords itself.)
  const playbackSchedule = useMemo(() => {
    if (!scoreModel) return NO_SCHEDULE
    if (otherPartNotes && practiceMode === 'trouble') return scheduleFor(otherPartNotes)
    if (withOthers && practiceMode === 'listen') return mixSchedule(scoreModel.notes, accompaniment)
    return scoreModel.playbackSchedule
  }, [scoreModel, otherPartNotes, practiceMode, withOthers, accompaniment])

  const [metronome, setMetronome] = useMetronomeSettings()
  // Per song (by file fingerprint), remembered in this browser.
  const [tempo, setTempo] = useSongTempo(notation?.fingerprint)

  const passageSongKey = notation?.fingerprint ?? notation?.catalogSongId ?? notation?.title
  const selectedBars = selection && selection.songKey === passageSongKey ? selection : null
  const passage = useMemo(() => vocalPassage(scoreModel?.bars ?? [], selectedBars, scoreModel?.duration ?? 0),
    [scoreModel, selectedBars])
  useEffect(() => {
    if (scoreModel?.bars?.length && selectedBars && !passage) {
      setSelection(null)
      setPassageNotice('The selected bars are unavailable in this score. Choose a new passage.')
    }
  }, [scoreModel, selectedBars, passage])
  // "bars 5–8" / "bar 5" / "pickup–bar 3": what Play and Sing will cover.
  const passageLabel = passage ? selectionLabel(passage).replace(/^./, (c) => c.toLowerCase()) : null

  const playback = useMidiPlayback({
    passage: practiceMode === 'wait' || shared?.phase === 'open' ? null : passage,
    playbackSchedule,
    cursorTimestamps: scoreModel?.cursorTimestamps ?? NO_TIMESTAMPS,
    sheetMusicRef,
    minDuration: scoreModel?.duration ?? 0,
    beats: scoreModel?.beats ?? NO_BEATS,
    metronome,
    rate: tempo / 100,
  })

  useOnboardingBusy(['counting', 'playing'].includes(playback.state))
  const transportBusy = ['counting', 'playing'].includes(playback.state)

  // One selection, however it was picked: bars tapped or dragged on the score, the From / To lists, a
  // saved section or a take's trouble spot (practice/barSelection.js). Picking stops what is playing.
  const setPassage = useCallback(
    (next) => {
      playback.stop()
      playback.setLoop(null)
      setPassageNotice(null)
      setSelection(next ? { ...next, songKey: passageSongKey } : null)
    },
    [playback, passageSongKey],
  )
  const handleBarTap = useCallback((number, options) => setPassage(tapBar(selectedBars, number, options)), [setPassage, selectedBars])
  const handleBarDrag = useCallback((anchor, number) => setPassage(dragBars(selectedBars, anchor, number)), [setPassage, selectedBars])
  // Starting from a selected bar, Play counts in a bar first (with the metronome's count-in off too).
  const playFromSelection = useCallback(() => playback.play({ countIn: Boolean(passage) }), [playback, passage])

  const melody = useMemo(() => (scoreModel ? melodyLine(scoreModel.notes) : []), [scoreModel])
  // Practice scores are kept per song, part, accompaniment and mode (on the device, and on the account when signed in).
  const practiceMelody = useMemo(() => passageNotes(melody, passage), [melody, passage])
  const runsSetting = {
    songKey: notation?.fingerprint,
    partId: selectedPart?.id,
    accompaniment: withOthers ? 'all' : 'solo',
  }

  // The practice session at this song (change: practice-sessions): starts
  // once the score is ready for a signed-in user, ends on leaving the song.
  // Opening a shared attempt isn't practising, so no session then.
  const sessionSong = useMemo(
    () => (notation ? { songId: notation.catalogSongId, fingerprint: notation.fingerprint, title: notation.title } : null),
    [notation],
  )
  // Set before opening a song from Practice sessions' "+ New session": its session starts fresh.
  const freshStartRef = useRef(false)
  const practiceSession = usePracticeSession({
    supabase,
    userId: auth.user?.id ?? null,
    song: sessionSong,
    freshStart: freshStartRef,
    enabled:
      section === 'songs' &&
      status === 'ready' &&
      shared?.phase !== 'open' &&
      (view === 'detail' || (view === 'sessions' && sessionsReturnTo === 'detail')),
  })

  // Wait for me / Trouble spots runs saved on the account (migration 0015).
  // The session is read when a run is saved, so a new session doesn't reload the chart.
  const runSessionId = useRef(null)
  useEffect(() => {
    runSessionId.current = practiceSession.session?.id ?? null
  })
  const runsUserId = auth.user?.id ?? null
  const runsFingerprint = notation?.fingerprint ?? null
  const runsSongId = notation?.catalogSongId ?? null
  const runsTitle = notation?.title ?? ''
  const runsPartId = selectedPart?.id ?? null
  const runsPartName = selectedPart?.name ?? null
  const runsAccompaniment = withOthers ? 'all' : 'solo'
  const runsRemotes = useMemo(() => {
    if (!runsUserId || !supabase || !runsFingerprint) return { wait: null, trouble: null }
    const remote = (mode) => {
      const setting = { songFingerprint: runsFingerprint, partId: runsPartId, accompaniment: runsAccompaniment, mode }
      return {
        load: async () => fromRemote(await listPracticeRuns(supabase, setting)),
        save: (run) =>
          savePracticeRun(supabase, {
            ...setting,
            score: run.score,
            notes: run.notes ?? null,
            songId: runsSongId,
            songTitle: runsTitle,
            partName: runsPartName,
            sessionId: runSessionId.current,
          }),
      }
    }
    return { wait: remote('wait'), trouble: remote('trouble') }
  }, [runsUserId, runsFingerprint, runsSongId, runsTitle, runsPartId, runsPartName, runsAccompaniment])

  // What a saved section records about this song and part. The part is named only when there is a choice.
  const sectionSong = useMemo(
    () =>
      runsFingerprint
        ? { songFingerprint: runsFingerprint, songId: runsSongId, songTitle: runsTitle, partId: runsPartId, partName: multiPart ? runsPartName : null }
        : null,
    [runsFingerprint, runsSongId, runsTitle, runsPartId, runsPartName, multiPart],
  )
  const { sections: savedSections, save: saveSection, practised: sectionPractised } = library
  const songSections = useMemo(
    () => (sectionSong ? sectionsForSong(savedSections, { songFingerprint: sectionSong.songFingerprint, partId: sectionSong.partId }) : []),
    [savedSections, sectionSong],
  )
  const savedSelection = sectionSong && passage ? findSection(savedSections, { ...sectionSong, instrument: 'voice', first: passage.first, last: passage.last }) : null
  const [savingSelection, setSavingSelection] = useState(false)
  // The last take of a passage, so bars saved right after singing them start with that score.
  const lastPassageTake = useRef(null)
  const saveSelection = useCallback(async () => {
    if (!sectionSong || !passage) return
    const take = lastPassageTake.current
    const sungJustNow =
      take && take.songFingerprint === sectionSong.songFingerprint && take.partId === sectionSong.partId && take.first === passage.first && take.last === passage.last
    setSavingSelection(true)
    await saveSection({ ...sectionSong, first: passage.first, last: passage.last, source: 'manual', score: sungJustNow ? take.score : null })
    setSavingSelection(false)
  }, [sectionSong, passage, saveSection])
  // A take's trouble spots, one tap each into the library, named from what the take heard.
  const spotActions = useMemo(
    () =>
      sectionSong && {
        isSaved: (spot) => Boolean(findSection(savedSections, { ...sectionSong, instrument: 'voice', first: spot.fromBar, last: spot.toBar })),
        save: (spot) =>
          saveSection({
            ...sectionSong,
            first: spot.fromBar,
            last: spot.toBar,
            note: spotNote(spot, midiToNoteName),
            score: spotScore(spot),
            source: 'take',
          }),
      },
    [sectionSong, savedSections, saveSection],
  )
  // A take of exactly a saved section's bars counts for that section.
  const handleScored = useCallback(
    ({ passage: sung, score }) => {
      if (!sung || !sectionSong) return
      const take = { songFingerprint: sectionSong.songFingerprint, partId: sectionSong.partId, first: sung.first, last: sung.last }
      lastPassageTake.current = { ...take, score }
      sectionPractised(take, score)
    },
    [sectionSong, sectionPractised],
  )

  // With all parts on screen, fade every note but the selected part's.
  useEffect(() => {
    const viewer = sheetMusicRef.current
    if (!viewer || !otherPartNotes) return undefined
    scoreModel.notes.forEach((note, i) => {
      if (note.partIndex !== 0) viewer.markNote(i, OTHER_PART_CLASS)
    })
    return () => viewer.clearMarks(OTHER_PART_CLASS)
  }, [scoreModel, otherPartNotes])

  useEffect(() => {
    if (!import.meta.env.DEV) return
    window.__harmonic = { ...(window.__harmonic ?? {}), playbackSchedule, otherPartNotes }
  }, [playbackSchedule, otherPartNotes])

  const handlePartChange = useCallback(
    (partId) => {
      if (partId === selectedPart?.id) return
      playback.stop()
      setScoreModel(null) // until the viewer has rendered the new selection
      setPracticePart(partId)
    },
    [playback, selectedPart],
  )

  const handleAccompanimentChange = useCallback(
    (value) => {
      if (value === accompaniment) return
      playback.stop()
      // The viewer re-renders only when the other parts appear or disappear; moving between rungs that show them is just a remix.
      if (multiPart && (value === 'solo') !== (accompaniment === 'solo')) setScoreModel(null)
      setAccompaniment(value)
    },
    [accompaniment, multiPart, playback],
  )

  const handleTransposeChange = useCallback(
    (next) => {
      if (next === shift) return
      playback.stop()
      setScoreModel(null) // the notes move: the panels wait for the viewer's new score model
      setSavedShift(next)
    },
    [shift, playback, setSavedShift],
  )

  // The notes don't change, so the panels keep the score model until the viewer hands over the new one.
  const handleSolfegeChange = useCallback(
    (on) => {
      if (on === solfegeOn) return
      playback.stop()
      setSolfegeOn(on)
      saveSolfegeOn(on)
    },
    [solfegeOn, playback],
  )

  const handleBack = useCallback(() => {
    playback.stop()
    setShared(null)
    setSelection(null)
    setPassageNotice(null)
    if (returnTo === 'learn') {
      setSection('learn')
      setView('library')
    } else {
      setView(returnTo)
    }
    setStatus('idle')
    setError(null)
    setNotation(null)
    setScoreModel(null)
    setArrangement(null)
  }, [playback, returnTo])

  // A saved section, from the practice library: its song opens (or comes back
  // to the front) on its part, in Listen, with its bars selected and on repeat,
  // ready to loop or sing. Found the way Practice sessions finds a song: the
  // catalog by id, a built-in or a file on this device by fingerprint.
  const openSavedSection = useCallback(
    async (saved) => {
      const pick = { first: saved.first, last: saved.last, loop: true, songKey: saved.songFingerprint }
      playback.stop()
      setPassageNotice(null)
      if (notation?.fingerprint === saved.songFingerprint) {
        setSelection(pick)
        if ((saved.partId ?? undefined) !== (selectedPart?.id ?? undefined) && saved.partId) handlePartChange(saved.partId)
        setPracticeMode('listen')
        if (view !== 'detail') {
          setScoreModel(null) // the viewer renders the score again; the panels wait for it
          setView('detail')
        }
        return
      }
      setReturnTo('sections')
      setSelection(pick) // kept through the load: it names this song's fingerprint
      const onPart = () => {
        if (saved.partId) setPracticePart(saved.partId)
        setPracticeMode('listen')
      }
      try {
        if (saved.songId) {
          beginLoad()
          const song = await fetchCatalogSong(supabase, saved.songId)
          if (!song) throw new Error('This catalog song is no longer available.')
          const bytes = await fetchCloudNotation(supabase, song)
          if (await loadFromArrayBuffer(bytes, `${song.title ?? saved.songTitle}.musicxml`, { title: song.title ?? saved.songTitle, catalogSongId: saved.songId })) onPart()
          return
        }
        beginLoad()
        for (const song of songLibrary) {
          const response = await fetch(song.url)
          if (!response.ok) continue
          const bytes = await response.arrayBuffer()
          if ((await fingerprintBytes(bytes)) === saved.songFingerprint) {
            if (await loadFromArrayBuffer(bytes, song.filename, { builtin: true })) onPart()
            return
          }
        }
        const mine = await loadMyFile(saved.songFingerprint)
        if (mine) {
          if (await loadFromArrayBuffer(mine.bytes, mine.name)) onPart()
          return
        }
        throw new Error(`Open ${saved.songTitle ? `“${saved.songTitle}”` : 'this song'}’s file once on this device to practise it here.`)
      } catch (err) {
        setSelection(null)
        beginLoad()
        fail(err, 'Could not open that song.')
      }
    },
    [playback, notation, selectedPart, handlePartChange, view, beginLoad, loadFromArrayBuffer, fail],
  )

  // Keys on the song screen: Space plays or pauses (Listen), R starts or stops a take (Listen), Esc
  // clears the selected bars. Never while typing, in a dialog, or when Space belongs to a focused button.
  const recordControl = useRef(null)
  const keysOn = section === 'songs' && view === 'detail' && Boolean(scoreModel) && shared?.phase !== 'open' && !settingsOpen
  useEffect(() => {
    if (!keysOn) return undefined
    const onKey = (event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"]')) return
      const recording = Boolean(recordControl.current?.listening)
      if (event.key === ' ') {
        if (practiceMode !== 'listen' || recording || target?.closest('button, a, [role="button"], [role="radio"], [role="tab"]')) return
        event.preventDefault()
        if (transportBusy) playback.pause()
        else playFromSelection()
      } else if (event.key === 'r' || event.key === 'R') {
        if (practiceMode !== 'listen' || event.repeat || !recordControl.current) return
        event.preventDefault()
        recordControl.current.toggle()
      } else if (event.key === 'Escape') {
        if (!selectedBars || recording || transportBusy) return
        event.preventDefault()
        setPassage(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keysOn, practiceMode, transportBusy, playback, playFromSelection, selectedBars, setPassage])

  // A level's song plays on the Songs screen, but the singer is still in
  // Learn: the capsule bar (and its colour) says so.
  const inLevelSong = section === 'songs' && view === 'detail' && returnTo === 'learn'
  const shownSection = inLevelSong ? 'learn' : section
  useUsageScreen(vocalScreen(section, view))

  const openSection = (next) => {
    if (next !== section) setStartOnWarmUp(false)
    if (inLevelSong && next !== 'compose') {
      // Learn leads back to the level; Songs to the song list, not the level's song.
      if (next === 'songs') {
        playback.stop()
        setReturnTo('library')
        setView('library')
        setStatus('idle')
        setError(null)
        setNotation(null)
        setScoreModel(null)
        setArrangement(null)
      } else {
        handleBack()
      }
      return
    }
    if (next === section) return
    if (section === 'songs') playback.stop()
    // Back to an open song: the viewer renders the score again; the panels wait for it.
    if (next === 'songs' && view === 'detail') setScoreModel(null)
    setSection(next)
  }

  // The Songs section: the song list, search, practice sessions, a shared
  // attempt, or the open song.
  const renderSongs = () => {
    if (view === 'library') {
      return (
        <div className="song-library-page">
          <header className="hm-hero rehearsal-library-only">
            <span className="hm-hero__badge" aria-hidden="true">
              <Mic size="1.1em" aria-hidden="true" />
            </span>
            <div>
              <h1 className="hm-hero__title">What do you want to sing today?</h1>
              <p className="hm-hero__subtitle">Pick a song, or bring your own MIDI, MusicXML or MuseScore file.</p>
            </div>
          </header>

          <div className="song-quick rehearsal-library-only">
            <SongQuickAction kind="search" icon={Search} label="Search songs" description="Browse the online song catalog" onClick={() => setView('search')} />
            <SongQuickAction
              kind="sessions"
              icon={CalendarDays}
              label="Practice sessions"
              description="Your previous sittings, attempts and notes"
              onClick={() => {
                setSessionsFor(null)
                setSessionsReturnTo('library')
                setView('sessions')
              }}
            />
            <SongQuickAction
              kind="sections"
              icon={Library}
              label="Practice library"
              description={
                library.sections.length
                  ? `${library.sections.filter((s) => !s.masteredAt).length} saved section${library.sections.filter((s) => !s.masteredAt).length === 1 ? '' : 's'} to work on`
                  : 'The bars you save to come back to'
              }
              onClick={() => {
                setSectionsReturnTo('library')
                setView('sections')
              }}
            />
          </div>

          {/* One list, each song once: the songs you've opened from a file
              (kept on your account) first, then the built-in ones. A song's
              shared rehearsals open from its card (SongRehearsals `attach`). */}
          <h2 className="song-library-heading rehearsal-library-only">Songs</h2>
            <SongRehearsals key={userId} userId={userId} supabase={supabase} instrument="voice"
              songs={songLibrary} onSelectSong={(song) => { markActive?.(); handleSongSelected(song) }} renderMeta={renderSongMeta} tip="vocal.songs"
              attach claimed={mySongIds}
              leading={({ actionFor }) => (
                <MySongs
                  instrument="voice"
                  userId={userId}
                  version={myFilesVersion}
                  onOpen={(file) => { markActive?.(); openMySong(file) }}
                  renderMeta={renderSongMeta}
                  titleOf={titleFromFilename}
                  renderAction={(file) => actionFor(file.id)}
                  onListed={setMySongIds}
                  showKept={false}
                  accept={NOTATION_ACCEPT}
                  emptyText="Songs you open from a file appear here first, kept for next time. Add one with the box at the bottom of this page."
                />
              )} />
          <div className="song-upload rehearsal-library-only">
            <span className="song-upload__plus" aria-hidden="true">
              ＋
            </span>
            <p>
              Have your own sheet music? Open it here.{' '}
              {userId ? 'It joins your songs, kept on your account, private to you.' : 'It joins your songs, kept on this device.'}
            </p>
            <NotationUploader onFileSelected={(file) => { markActive?.(); handleFileSelected(file) }} disabled={false} />
          </div>
        </div>
      )
    }

    if (view === 'sections') {
      const toSong = sectionsReturnTo === 'detail' && notation
      return (
        <div className="vocal-tab">
          <div className="vocal-tab__toolbar">
            <button
              type="button"
              className="vocal-tab__back"
              onClick={() => {
                if (toSong) {
                  setScoreModel(null) // the viewer renders the score again; the panels wait for it
                  setView('detail')
                  return
                }
                setView('library')
              }}
            >
              {toSong ? `← ${notation.title}` : '← Songs'}
            </button>
            <span className="vocal-tab__song-title">Practice library</span>
          </div>
          <PracticeSectionLibrary
            title={null}
            sections={library.sections}
            ready={library.ready}
            offline={library.offline}
            error={library.error}
            signedIn={Boolean(userId && supabase)}
            onOpen={(saved) => {
              markActive?.()
              openSavedSection(saved)
            }}
            onMaster={library.master}
            onRemove={library.remove}
          />
        </div>
      )
    }

    if (view === 'search') {
      return (
        <div className="vocal-tab">
          <div className="vocal-tab__toolbar">
            <button type="button" className="vocal-tab__back" onClick={() => setView('library')}>
              ← Songs
            </button>
            <span className="vocal-tab__song-title">Search songs</span>
          </div>
          <TipAnchor id="vocal.search"><OnlineSongs configured={auth.configured} supabase={supabase} onSelectSong={handleCloudSongSelected} /></TipAnchor>
        </div>
      )
    }

    // Practise / + New session on a song card in Practice sessions: back to the
    // song if it is the one open, else open it (catalog, built-in, or a file
    // kept on this device), continuing a recent session or starting a new one.
    const practiseFromSessions = async (entry, { fresh = false } = {}) => {
      const sameSong =
        notation &&
        (entry.song_id ? notation.catalogSongId === entry.song_id : notation.fingerprint === entry.song_fingerprint)
      if (sameSong && sessionsReturnTo === 'detail') {
        if (fresh) practiceSession.startNew()
        setScoreModel(null) // the viewer renders the score again; the panels wait for it
        setView('detail')
        return
      }
      freshStartRef.current = fresh
      setReturnTo('library')
      const title = entry.song_title
      try {
        if (entry.song_id) {
          beginLoad()
          const song = await fetchCatalogSong(supabase, entry.song_id)
          if (!song) throw new Error('This catalog song is no longer available.')
          const bytes = await fetchCloudNotation(supabase, song)
          await loadFromArrayBuffer(bytes, `${song.title ?? title}.musicxml`, { title: song.title ?? title, catalogSongId: entry.song_id })
          return
        }
        for (const song of songLibrary) {
          const response = await fetch(song.url)
          if (!response.ok) continue
          const bytes = await response.arrayBuffer()
          if ((await fingerprintBytes(bytes)) === entry.song_fingerprint) {
            await loadFromArrayBuffer(bytes, song.filename, { builtin: true })
            return
          }
        }
        const mine = await loadMyFile(entry.song_fingerprint)
        if (mine) {
          await loadFromArrayBuffer(mine.bytes, mine.name)
          return
        }
        throw new Error(`Open ${title ? `“${title}”` : 'this song'}’s file once on this device to practise it again.`)
      } catch (err) {
        freshStartRef.current = false
        beginLoad()
        fail(err, 'Could not open that song.')
      }
    }

    if (view === 'sessions') {
      const toSong = sessionsReturnTo === 'detail' && notation
      const back = () => {
        if (toSong) {
          setScoreModel(null) // the viewer renders the score again; the panels wait for it
          setView('detail')
          return
        }
        setView('library')
        setStatus('idle')
        setNotation(null)
        setScoreModel(null)
      }
      return (
        <div className="vocal-tab">
          <div className="vocal-tab__toolbar">
            <button type="button" className="vocal-tab__back" onClick={back}>
              {toSong ? `← ${notation.title}` : '← Songs'}
            </button>
            <TipAnchor id="vocal.sessions" visit={sessionsFor?.fingerprint}><span className="vocal-tab__song-title">Practice sessions</span></TipAnchor>
          </div>
          <PracticeSessions
            key={sessionsFor ? (sessionsFor.songId ?? sessionsFor.fingerprint ?? sessionsFor.title) : 'all'}
            auth={auth}
            supabase={supabase}
            song={sessionsFor}
            instrument="voice"
            onPractise={practiseFromSessions}
            onStartPractice={back}
            practiceActionLabel={toSong ? 'Return to song' : 'Open song library'}
            onOpenAttempt={(id) => {
              reviewReturn.current = toSong ? { notation, practicePart, practiceMode, accompaniment, returnTo } : null
              // Your own past attempt, back on its score with the green and red notes and the pitch trace.
              setShared(null)
              setOpenTryId(id)
              setView('detail')
            }}
          />
        </div>
      )
    }

    const sharedGate =
      shared ??
      (!auth.ready
        ? { phase: 'loading' }
        : !auth.configured
          ? { phase: 'error', error: 'Shared attempts need the cloud, which isn’t configured on this copy of the app.' }
          : !auth.user
            ? { phase: 'signin' }
            : { phase: 'loading' })

    if (view === 'shared') {
      return (
        <div className="vocal-tab">
          <SharedAttemptGate
            shared={sharedGate}
            onNavigateHome={() => onNavigate('home')}
            onFileSelected={handleSharedFile}
            onOpenAnyway={handleSharedOpenAnyway}
            onClose={closeShared}
          />
        </div>
      )
    }

    const viewingShared = shared?.phase === 'open'
    // What a shared attempt needs to name this song without uploading it.
    const shareSong = notation && {
      songId: notation.catalogSongId,
      title: notation.title,
      // Shared attempts record the format as MIDI / MusicXML / MXL; a MuseScore file opens as MusicXML.
      format: notation.format === 'musescore' ? 'musicxml' : notation.format,
      fingerprint: notation.fingerprint,
      builtin: notation.builtin,
      partId: selectedPart?.id ?? null,
      partName: selectedPart?.name ?? scoreModel?.partNames?.[0] ?? null,
      withOthers,
      shift,
    }

    // What the settings sheet is set to, in one line under the mode cards.
    const settingsSummary = [
      multiPart && selectedPart?.name,
      multiPart &&
        !viewingShared &&
        (practiceMode === 'listen'
          ? LISTEN_MIXES.find((m) => m.id === accompaniment)?.label
          : withOthers
            ? 'With all parts'
            : 'By myself'),
      solfegeOn ? 'Solfège' : 'Lyrics',
      shift !== 0 && `Key ${shift > 0 ? '+' : '−'}${Math.abs(shift)}`,
      scoreModel && practiceMode !== 'wait' && `${tempo}% tempo`,
      scoreModel && practiceMode !== 'wait' && metronome.on && 'Click on',
    ]
      .filter(Boolean)
      .join(' · ')

    return (
      <div className="vocal-tab" data-practice-mode={viewingShared ? 'shared' : practiceMode}>
        <div className="vocal-tab__toolbar">
          <button type="button" className="vocal-tab__back" onClick={viewingShared ? closeShared : handleBack}>
            {viewingShared
              ? '← Close'
              : returnTo === 'search'
                ? '← Search'
                : returnTo === 'learn'
                  ? '← Learn'
                  : returnTo === 'sections'
                    ? '← Library'
                    : '← Songs'}
          </button>
          <span className="vocal-tab__song-title">{notation?.title}</span>
          {notation && <span className="vocal-tab__format">{FORMAT_LABEL[notation.format]}</span>}
          {notation && (
            <div className="vocal-tab__actions">
              <button
                type="button"
                className="v-btn v-btn--secondary v-btn--sm vocal-tab__settings"
                onClick={() => setSettingsOpen(true)}
                aria-haspopup="dialog"
                title={settingsSummary}
              >
                <span aria-hidden="true"><Settings size="1.1em" aria-hidden="true" /></span>
                <span className="vocal-tab__settings-text">
                  Settings<small>{settingsSummary}</small>
                </span>
              </button>
              <Menu label="More song actions">
                {!viewingShared && auth.user && supabase && (
                  <button
                    type="button"
                    className="vocal-tab__sessions-link"
                    onClick={() => {
                      playback.stop()
                      setSessionsFor(sessionSong)
                      setSessionsReturnTo('detail')
                      setView('sessions')
                    }}
                  >
                    <CalendarDays size="1.1em" aria-hidden="true" /> Practice sessions
                  </button>
                )}
                {!viewingShared && (
                  <button
                    type="button"
                    className="vocal-tab__sessions-link"
                    onClick={() => {
                      playback.stop()
                      setSectionsReturnTo('detail')
                      setView('sections')
                    }}
                  >
                    <Library size="1.1em" aria-hidden="true" /> Practice library
                  </button>
                )}
                <ExportButtons notation={exportable} scoreModel={scoreModel} disabled={!scoreModel} />
              </Menu>
            </div>
          )}
        </div>

        {status === 'loading' && <p className="vocal-tab__status vocal-tab__status--loading">Getting your song ready…</p>}
        {status === 'error' && <p className="vocal-tab__status vocal-tab__status--error">{error}</p>}

        {notation && arrangement && (
          <details className="vocal-tab__arranged">
            <summary>
              <Sparkles size="1.1em" aria-hidden="true" /> Arranged for {arrangement.voicing} in {arrangement.key}
            </summary>
            <p>
              {arrangement.shift % 12 !== 0 &&
                `Moved ${arrangement.shift > 0 ? 'up' : 'down'} ${Math.abs(arrangement.shift % 12)} semitone${Math.abs(arrangement.shift % 12) === 1 ? '' : 's'} from the recording, `}
              with the melody in {arrangement.melodyPart}.{' '}
              {arrangement.video && (
                <>
                  From{' '}
                  <a href={arrangement.video.url} target="_blank" rel="noreferrer">
                    {arrangement.video.title ?? 'this YouTube video'}
                  </a>
                  .{' '}
                </>
              )}
              {arrangement.lyrics === 'official' && 'The lyrics are the published ones, placed by ear. '}
              {arrangement.lyrics === 'heard' && 'The lyrics are as heard by ear, so check them. '}
              {arrangement.lyrics === 'aligned' && 'The tune is written from the published lyrics, a note for each syllable, pitched and timed by ear. '}
              The harmony is written new from the song’s chords, and the notes are heard by ear: give it a listen and
              fix what’s off.
            </p>
          </details>
        )}

        {notation && (
          <>
            {!viewingShared && scoreModel && (
              <KeySuggestion
                songId={notation.fingerprint ?? notation.title}
                notes={fitNotes}
                keyInfo={keyInfo}
                shift={shift}
                onChange={handleTransposeChange}
              />
            )}
            <div className="v-score-row">
              <SheetMusicViewer
                key={viewingShared ? shared.attempt.id : passageSongKey}
                ref={sheetMusicRef}
                content={viewerContent}
                onReady={handleSheetReady}
                onError={handleSheetError}
                tempoFactor={tempo / 100}
                bars={scoreModel?.bars}
                selection={viewingShared ? null : passage}
                selectable={Boolean(scoreModel) && !viewingShared && !transportBusy}
                onBarTap={handleBarTap}
                onBarDrag={handleBarDrag}
                noteCue={noteCue}
              />
              {/* The live pitch meter is portalled here while someone sings (RecordPanel). */}
              <div className="v-score-row__meter" ref={setMeterSlot} />
            </div>
            <Sheet open={settingsOpen} title="Song settings" onClose={closeSettings}>
              {multiPart && (
                <div className="v-setting">
                  <h3 className="v-setting__label">Your part</h3>
                  <PartTabs parts={parts} selected={selectedPart?.id} onSelect={handlePartChange} />
                </div>
              )}
              {multiPart && !viewingShared && (
                <div className="v-setting">
                  <h3 className="v-setting__label">{practiceMode === 'listen' ? 'What plays' : 'Practise with'}</h3>
                  <AccompanimentToggle
                    value={accompaniment}
                    mode={practiceMode}
                    options={practiceMode === 'listen' ? LISTEN_MIXES : undefined}
                    onChange={handleAccompanimentChange}
                    disabled={!scoreModel}
                  />
                </div>
              )}
              <div className="v-setting">
                <h3 className="v-setting__label">Under the notes</h3>
                <SolfegeToggle on={solfegeOn} doName={solfege?.doName} onChange={handleSolfegeChange} disabled={!scoreModel} />
              </div>
              <div className="v-setting">
                <h3 className="v-setting__label">While it plays</h3>
                <NoteCueToggle on={noteCue} onChange={setNoteCue} />
              </div>
              {!viewingShared && (
                <div className="v-setting">
                  <h3 className="v-setting__label">Key</h3>
                  <TransposeControl
                    shift={shift}
                    onChange={handleTransposeChange}
                    notes={fitNotes}
                    keyInfo={keyInfo}
                    disabled={!scoreModel}
                  />
                </div>
              )}
              {/* Wait for me has no transport to click along with or slow down. */}
              {scoreModel && practiceMode !== 'wait' && (
                <div className="v-setting">
                  <h3 className="v-setting__label">Metronome &amp; tempo</h3>
                  <MetronomeControl settings={metronome} onChange={setMetronome} beat={playback.beat} />
                  <TempoControl
                    pct={tempo}
                    onChange={setTempo}
                    bpm={scoreModel.startBpm}
                    disabled={playback.state === 'counting'}
                  />
                </div>
              )}
            </Sheet>
            {scoreModel?.bars?.length > 0 && !viewingShared && (
              <VocalPassagePicker
                bars={scoreModel.bars}
                selection={passage}
                disabled={transportBusy}
                onChange={setPassage}
                canLoop={practiceMode === 'listen'}
                saved={savedSelection}
                onSave={sectionSong ? saveSelection : null}
                saving={savingSelection}
              />
            )}
            {passageNotice && <p className="v-passage__notice" role="status">{passageNotice}</p>}
            {scoreModel && !viewingShared && songSections.length > 0 && (
              <SavedSectionChips
                sections={songSections}
                selection={passage}
                disabled={transportBusy}
                onPick={(saved) => setPassage({ first: saved.first, last: saved.last, loop: practiceMode === 'listen' })}
                onOpenLibrary={() => {
                  playback.stop()
                  setSectionsReturnTo('detail')
                  setView('sections')
                }}
              />
            )}
            {scoreModel && practiceMode === 'wait' ? (
              // Keyed by part so switching parts starts the mode fresh on the new line.
              <WaitModePlayer
                key={`${selectedPart?.id}:${passage?.start}:${passage?.end}`}
                passage={passage}
                melody={practiceMelody}
                startTime={passage?.start}
                duration={passage?.end ?? playback.duration}
                sheetMusicRef={sheetMusicRef}
                backingNotes={withOthers ? otherPartNotes : null}
                runsKey={runsKey({ ...runsSetting, mode: 'wait' })}
                runsRemote={runsRemotes.wait}
                meterSlot={meterSlot}
              />
            ) : scoreModel && practiceMode === 'trouble' ? (
              <TroubleSpotsPlayer
                key={`${selectedPart?.id}:${passage?.start}:${passage?.end}`}
                passage={passage}
                melody={practiceMelody}
                playback={playback}
                sheetMusicRef={sheetMusicRef}
                runsKey={runsKey({ ...runsSetting, mode: 'trouble' })}
                runsRemote={runsRemotes.trouble}
                meterSlot={meterSlot}
              />
            ) : (
              <TipAnchor id="vocal.song.modes" visit={notation.fingerprint} ready={!viewingShared}>
              <div className="v-dock">
                {/* RecordPanel portals its Sing / Stop button here: the one primary action, next to Play. */}
                {practiceMode === 'listen' && !viewingShared && <div className="v-dock__action" ref={setActionSlot} />}
                {playback.loop?.label && (
                  <button
                    type="button"
                    className="v-dock__loop"
                    onClick={() => playback.setLoop(null)}
                    title="Stop looping"
                  >
                    <Repeat size="1.1em" aria-hidden="true" /> {playback.loop.label} <span aria-hidden="true"><X size="1.1em" aria-hidden="true" /></span>
                  </button>
                )}
                <PlaybackControls
                  state={playback.state}
                  position={playback.position}
                  startTime={passage?.start}
                  duration={passage?.end ?? playback.duration}
                  rate={playback.rate}
                  rangeLabel={passageLabel}
                  onPlay={() => { markActive?.(); return playFromSelection() }}
                  onPause={playback.pause}
                  onStop={playback.stop}
                  onSeek={playback.seek}
                  disabled={!scoreModel}
                />
              </div>
              </TipAnchor>
            )}
            {scoreModel && viewingShared && (
              <SharedAttemptPanel
                attempt={shared.attempt}
                scoreModel={scoreModel}
                sheetMusicRef={sheetMusicRef}
                supabase={supabase}
                viewerId={userId}
                onOpenAttempt={openTry}
              />
            )}
            {scoreModel && practiceMode === 'listen' && !viewingShared && (
              <RecordPanel
                key={`${selectedPart?.id}:${passage?.start}:${passage?.end}`}
                passage={passage}
                passageLabel={passageLabel}
                onScored={handleScored}
                spotActions={spotActions}
                controlRef={recordControl}
                scoreModel={scoreModel}
                playback={playback}
                sheetMusicRef={sheetMusicRef}
                title={notation.title}
                auth={auth}
                supabase={supabase}
                shareSong={shareSong}
                session={auth.user && supabase ? practiceSession : null}
                meterSlot={meterSlot}
                actionSlot={actionSlot}
              />
            )}
          </>
        )}
      </div>
    )
  }

  return (
    <div className={`vocal-frame vocal-frame--${shownSection}`}>
      <div className="vocal-frame__top">
        <nav className="vocal-frame__sections" aria-label="Vocal">
          {SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`vocal-frame__section vocal-frame__section--${item.id} ${shownSection === item.id ? 'vocal-frame__section--active' : ''}`}
              aria-pressed={shownSection === item.id}
              onClick={() => openSection(item.id)}
            >
              <span className="vocal-frame__section-icon" aria-hidden="true">
                <item.icon size="1.1em" aria-hidden="true" />
              </span>
              <span className="vocal-frame__section-label">{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="vocal-frame__end">
          <PracticeHeaderControls
            streak={streak}
            practisedToday={streakLit}
            startHint="Finish a lesson, test, warm-up or run to start a streak"
          />
          <AccountChip auth={auth} onNavigate={onNavigate} />
        </div>
      </div>
      <div className="vocal-frame__body" key={section}>
        {section === 'compose' ? (
          <div className="vocal-tab">
            <TipAnchor id="vocal.compose">
              <ArrangePanel onArranged={handleArranged} auth={auth} supabase={supabase} />
            </TipAnchor>
          </div>
        ) : section === 'learn' ? (
          <div className="vocal-tab">
            <VocalLearn onOpenSong={openLevelSong} focusLevel={learnLevel} initialWarmUp={startOnWarmUp} />
          </div>
        ) : (
          renderSongs()
        )}
      </div>
    </div>
  )
}

export default VocalTab
