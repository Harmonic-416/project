// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import TakeSummary from '../src/tabs/vocal/components/TakeSummary.jsx'
import VocalPassagePicker from '../src/tabs/vocal/components/VocalPassagePicker.jsx'
import PracticeSectionLibrary from '../src/ui/PracticeSectionLibrary.jsx'
import { MASTERY_TAKES, makeSection, recordPractice, setMastered } from '../src/tabs/shared/sectionLibrary.js'

afterEach(cleanup)

const bars = [0, 1, 2, 3, 4, 5].map((number) => ({ number, time: number * 2 }))

describe('the passage strip', () => {
  it('invites a tap on the score with nothing selected, and reads a selection back', () => {
    const onChange = vi.fn()
    const { rerender } = render(<VocalPassagePicker bars={bars} selection={null} onChange={onChange} />)
    expect(screen.getByText(/Tap a bar on the score/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Loop/ })).toBeNull()
    rerender(<VocalPassagePicker bars={bars} selection={{ first: 2, last: 3, loop: false }} onChange={onChange} onSave={() => {}} />)
    expect(screen.getByText('Bars 2–3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Loop/ }))
    expect(onChange).toHaveBeenLastCalledWith({ first: 2, last: 3, loop: true })
    fireEvent.click(screen.getByRole('button', { name: /To end/ }))
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ first: 2, last: 5 }))
    fireEvent.click(screen.getByRole('button', { name: /Clear the selected bars/ }))
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('picks bars from the lists too, and choosing every bar is the whole song again', () => {
    const onChange = vi.fn()
    render(<VocalPassagePicker bars={bars} selection={{ first: 2, last: 3, loop: false }} onChange={onChange} />)
    const [from, to] = screen.getAllByRole('combobox')
    fireEvent.change(to, { target: { value: '4' } })
    expect(onChange).toHaveBeenLastCalledWith({ first: 2, last: 4, loop: false })
    fireEvent.change(from, { target: { value: '0' } })
    expect(onChange).toHaveBeenLastCalledWith({ first: 0, last: 3, loop: false })
    expect(within(from).getByRole('option', { name: 'Pickup' })).toBeTruthy()
  })

  it('shows a saved selection as saved', () => {
    render(<VocalPassagePicker bars={bars} selection={{ first: 2, last: 3, loop: false }} onChange={() => {}} saved={{ name: 'Bars 2–3' }} onSave={() => {}} />)
    expect(screen.getByRole('button', { name: /Saved/ }).disabled).toBe(true)
  })
})

describe('saving a take’s trouble spots', () => {
  const summary = {
    hit: 7,
    total: 9,
    ratio: 7 / 9,
    stars: 2,
    title: 'Nice — a few to fix',
    moreSpots: 0,
    spots: [
      { label: 'Bar 4', fromBar: 4, toBar: 4, time: 8, endTime: 10, direction: 'flat', words: 'flat', glyph: '↑', total: 2, hit: 0, worstNote: 67 },
      { label: 'Bars 6–7', fromBar: 6, toBar: 7, time: 12, endTime: null, direction: 'silent', words: 'not heard', glyph: '·', total: 3, hit: 1, worstNote: null },
    ],
  }

  it('offers each spot with one tap, and all of them at once', () => {
    const saved = new Set()
    const spotActions = { isSaved: (spot) => saved.has(spot.label), save: vi.fn((spot) => saved.add(spot.label)) }
    const { rerender } = render(
      <TakeSummary summary={summary} accuracy={70} octaveAccuracy={null} onLoop={() => {}} passageLabel="bars 2–7" spotActions={spotActions} />,
    )
    expect(screen.getByText('Bars 2–7 only')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save Bar 4 to your practice library' }))
    expect(spotActions.save).toHaveBeenCalledWith(summary.spots[0])
    rerender(<TakeSummary summary={summary} accuracy={70} octaveAccuracy={null} onLoop={() => {}} spotActions={spotActions} />)
    expect(screen.getByRole('button', { name: 'Bar 4 is in your practice library' }).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: /Save all/ })).toBeNull() // one left: its own button is enough
  })

  it('offers Save all when several spots are unsaved, and nothing without a library', () => {
    const spotActions = { isSaved: () => false, save: vi.fn() }
    const { rerender } = render(<TakeSummary summary={summary} accuracy={70} octaveAccuracy={null} onLoop={() => {}} spotActions={spotActions} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save all 2' }))
    expect(spotActions.save).toHaveBeenCalledTimes(2)
    rerender(<TakeSummary summary={summary} accuracy={70} octaveAccuracy={null} onLoop={() => {}} />)
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull()
  })
})

describe('the practice library view', () => {
  const song = { songFingerprint: 'd'.repeat(64), songTitle: 'Amazing Grace' }
  let n = 0
  const make = (fields) => makeSection({ id: `s${(n += 1)}`, ...song, at: 1000, ...fields })

  it('explains how sections get there when it is empty', () => {
    render(<PracticeSectionLibrary sections={[]} onOpen={() => {}} onMaster={() => {}} onRemove={() => {}} />)
    expect(screen.getByText(/Nothing saved yet/)).toBeTruthy()
    expect(screen.getByText(/beside a spot under “Go back to”/)).toBeTruthy()
  })

  it('lists sections worst first with their stats, mastered last, and opens one', () => {
    const onOpen = vi.fn()
    const onMaster = vi.fn()
    let ready = make({ first: 9, last: 12, partName: 'Tenor 1', score: 70 })
    for (let i = 0; i < MASTERY_TAKES; i += 1) ready = recordPractice(ready, 95, 2000 + i)
    const weak = make({ first: 4, last: 4, note: 'flat on G4', score: 20 })
    const done = setMastered(make({ first: 1, last: 2, score: 100 }), true, 5000)
    render(<PracticeSectionLibrary sections={[done, ready, weak]} signedIn onOpen={onOpen} onMaster={onMaster} onRemove={() => {}} />)
    const items = screen.getAllByRole('listitem')
    expect(items.map((li) => within(li).getByRole('button', { name: /^Practise/ }).getAttribute('aria-label'))).toEqual([
      'Practise Bar 4 of Amazing Grace',
      'Practise Bars 9–12 of Amazing Grace',
      'Practise Bars 1–2 of Amazing Grace',
    ])
    expect(within(items[0]).getByText(/flat on G4/)).toBeTruthy()
    expect(items[1].textContent).toMatch(/last 95%.*best 95%.*4 tries/)
    expect(within(items[2]).getByText('Mastered')).toBeTruthy()
    fireEvent.click(within(items[1]).getByRole('button', { name: /Mark mastered/ }))
    expect(onMaster).toHaveBeenCalledWith(ready.id, true)
    fireEvent.click(within(items[0]).getByRole('button', { name: /^Practise/ }))
    expect(onOpen).toHaveBeenCalledWith(weak)
  })

  it('asks before removing, and says where signed-out sections are kept', () => {
    const onRemove = vi.fn()
    const s = make({ first: 3, last: 3 })
    render(<PracticeSectionLibrary sections={[s]} onOpen={() => {}} onMaster={() => {}} onRemove={onRemove} />)
    expect(screen.getByText(/Kept on this device/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Bar 3 of Amazing Grace' }))
    expect(onRemove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Remove\?/ }))
    expect(onRemove).toHaveBeenCalledWith(s.id)
  })
})
