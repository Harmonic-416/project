import { expect, it } from 'vitest'
import { appForInstrument, appPathFor, linkElsewhere, otherApp } from '../src/shell/appRoute.js'

const ID = '2d3d064a-5eff-4b74-9840-46bfc2edda7e'

it('forwards the bare address to Vocal', () => {
  expect(appPathFor({ search: '', hash: '' })).toBe('/vocal')
  expect(appPathFor({})).toBe('/vocal')
})

it.each([
  ['an old sung-attempt link', `?attempt=${ID}`, null, `/vocal?attempt=${ID}`],
  ['an old guitar-attempt link', `?attempt=${ID}&instrument=guitar`, null, `/guitar?attempt=${ID}&instrument=guitar`],
  ['a guitar link even from a Vocal tab', `?attempt=${ID}&instrument=guitar`, 'vocal', `/guitar?attempt=${ID}&instrument=guitar`],
  ['a guitar rehearsal link', `?rehearsal=${ID}&instrument=guitar`, null, `/guitar?rehearsal=${ID}&instrument=guitar`],
  ['an invite link', '?invite=a1b2c3d4e5f60718', null, '/vocal?invite=a1b2c3d4e5f60718'],
])('forwards %s with its query', (_name, search, lastApp, path) => {
  expect(appPathFor({ search, hash: '' }, lastApp)).toBe(path)
})

it.each([
  ['Supabase’s ?code=', { search: '?code=abc123', hash: '' }, '/guitar?code=abc123'],
  ['a bounced sign-in’s ?error=', { search: '?error=access_denied&error_description=No', hash: '' }, '/guitar?error=access_denied&error_description=No'],
  ['an implicit-flow #access_token=', { search: '', hash: '#access_token=t&refresh_token=r' }, '/guitar#access_token=t&refresh_token=r'],
  ['Google’s #id_token=', { search: '', hash: '#state=s&id_token=x' }, '/guitar#state=s&id_token=x'],
])('brings a sign-in round trip (%s) back to the app it left', (_name, location, path) => {
  expect(appPathFor(location, 'guitar')).toBe(path)
})

it('ignores an unknown remembered app', () => {
  expect(appPathFor({ search: '?code=1', hash: '' }, 'piano')).toBe('/vocal?code=1')
})

it('sends a link that belongs to the other app there, and leaves this app’s links alone', () => {
  expect(linkElsewhere('vocal', `?attempt=${ID}&instrument=guitar`)).toBe(`/guitar?attempt=${ID}&instrument=guitar`)
  expect(linkElsewhere('guitar', `?attempt=${ID}`)).toBe(`/vocal?attempt=${ID}`)
  expect(linkElsewhere('guitar', `?rehearsal=${ID}`)).toBe(`/vocal?rehearsal=${ID}`)
  expect(linkElsewhere('vocal', `?attempt=${ID}`)).toBeNull()
  expect(linkElsewhere('guitar', `?attempt=${ID}&instrument=guitar`)).toBeNull()
  expect(linkElsewhere('guitar', '?invite=a1b2c3d4e5f60718')).toBeNull()
  expect(linkElsewhere('vocal', '')).toBeNull()
})

it('names apps by instrument', () => {
  expect(appForInstrument('voice')).toBe('vocal')
  expect(appForInstrument('guitar')).toBe('guitar')
  expect(appForInstrument(undefined)).toBe('vocal')
  expect(otherApp('vocal')).toBe('guitar')
  expect(otherApp('guitar')).toBe('vocal')
})
