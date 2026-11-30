import { beatClock } from '../../app/src/tabs/guitar/song/transcribe/beatWarp.js'
import { alignLyrics } from '../../app/src/tabs/vocal/arrange/lyrics.js'
import { guessTrack, hearWords, officialLyrics } from './lyrics.js'
import { lyricsFirstSolo, sameRecording, soloProblem } from './lyricsFirst.js'

/**
 * The lyrics for one video, as arrangeAudio's `lyrics` hook: the published
 * lyrics are looked up (LRCLIB) as soon as the video is known, and
 * `hear(vocals)` runs Whisper on the separated vocals and lines the two up
 * (alignLyrics). Lyrics are a bonus: if anything fails, the arrangement
 * goes on without them. `source()` says what was used afterwards:
 * 'official' (LRCLIB's words, timed by Whisper), 'heard' (Whisper's alone),
 * 'aligned' (LRCLIB's synced words, each syllable force-aligned on the
 * singer and given its own note: the lyrics-first solo) or null.
 *
 * `solo` (only with `solo: 'lyrics'`, the worker's ARRANGER_SOLO=lyrics) is
 * arrangeAudio's `solo` hook: the lyrics-first solo when LRCLIB has synced
 * lines for this very recording and the alignment clears lyricsFirst.js's
 * SANITY bars; otherwise { reason } and the tracked tune stays.
 */
export function lyricsFor(info, { cacheDir, log = () => {}, solo: soloMode = null }) {
  const named = info.track ? { artist: info.artist, track: info.track } : guessTrack(info.title, info.channel)
  const published = officialLyrics({ ...named, duration: info.duration }).catch(() => null)
  let source = null
  const who = `${named.artist ?? '?'} – ${named.track}`
  return {
    async hear(vocals) {
      try {
        const [heard, official] = await Promise.all([hearWords(vocals, { cacheDir }), published])
        const aligned = alignLyrics(heard, official)
        log(`lyrics: ${heard.length} words heard, ${official ? 'published lyrics found' : 'no published lyrics'} (${who})`)
        source = aligned.words.length ? aligned.source : null
        return aligned.words
      } catch (err) {
        log('lyrics failed:', err)
        return null
      }
    },
    source: () => source,
    solo:
      soloMode === 'lyrics'
        ? async ({ voice, f0, beats }) => {
            const official = await published
            const seconds = voice.length / 16000
            const fallback = (reason, extra = {}) => {
              log(`solo: tracked tune (${reason})`)
              return { reason, ...extra }
            }
            if (!official) return fallback(`no published lyrics on LRCLIB for ${who}`)
            if (!official.synced?.length) return fallback('LRCLIB has no synced lyrics for this song')
            if (!sameRecording(official.duration, seconds)) return fallback(`LRCLIB's track is ${official.duration ?? '?'} s, the recording ${seconds.toFixed(0)} s: not the same recording`)
            const started = Date.now()
            const runtime = await import('onnxruntime-node')
            const built = await lyricsFirstSolo(voice, f0, {
              synced: official.synced.map((l) => ({ time: l.time, text: l.line })),
              lrcDuration: official.duration,
              period: beats?.length > 1 ? beatClock(beats).period : 0.5,
              runtime,
              cacheDir,
            })
            const summary = { ...built?.info }
            delete summary.lineScores
            const problem = built ? soloProblem(built.info) : 'the aligner found no lyric windows'
            if (problem) return fallback(`lyrics-first rejected: ${problem}`, { info: summary })
            log(`solo: lyrics-first (${((Date.now() - started) / 1000).toFixed(1)} s): ${JSON.stringify(summary)}`)
            source = 'aligned'
            return { notes: built.notes, words: built.words, info: summary }
          }
        : null,
  }
}
