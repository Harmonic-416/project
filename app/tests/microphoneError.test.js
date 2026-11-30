import { expect, it } from 'vitest'
import { microphoneError } from '../src/audio/capture/microphoneError.js'

it.each([
  ['NotAllowedError', /Allow microphone access/],
  ['NotFoundError', /Connect or select a microphone/],
  ['NotReadableError', /close other apps using it/],
])('gives the musician a recovery action for %s', (name, action) => {
  expect(microphoneError({ name })).toMatch(action)
})
