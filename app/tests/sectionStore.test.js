import { describe, expect, it, vi } from 'vitest'
import { makeSection } from '../src/tabs/shared/sectionLibrary.js'
import { createSectionStore, loadLocalSections, sectionsKey } from '../src/tabs/shared/sectionStore.js'

const SONG = 'c'.repeat(64)
const section = (first, last, extra = {}) => makeSection({ id: `local-${first}-${last}`, songFingerprint: SONG, songTitle: 'Song', first, last, at: 1, ...extra })

function memoryStorage() {
  const data = new Map()
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  }
}

const blocked = {
  getItem: () => {
    throw new Error('SecurityError')
  },
  setItem: () => {
    throw new Error('QuotaExceededError')
  },
  removeItem: () => {
    throw new Error('SecurityError')
  },
}

function fakeRemote(rows = []) {
  let n = 0
  const list = [...rows]
  return {
    list: vi.fn(async () => [...list]),
    insert: vi.fn(async (s) => {
      const saved = { ...s, id: `uuid-${(n += 1)}` }
      list.push(saved)
      return saved
    }),
    update: vi.fn(async (s) => s),
    remove: vi.fn(async () => {}),
    rows: list,
  }
}

describe('signed out: sections stay in this browser', () => {
  it('saves, updates and removes under the guest key, and survives a new store (a reload)', async () => {
    const storage = memoryStorage()
    const store = createSectionStore({ storage })
    expect(await store.load()).toEqual({ sections: [], offline: false })
    await store.add(section(4, 4))
    await store.add(section(4, 4)) // the same passage again is one section
    const [saved] = await store.add(section(2, 5))
    expect(store.current()).toHaveLength(2)
    await store.update({ ...saved, timesPractised: 3 })
    const again = createSectionStore({ storage })
    expect((await again.load()).sections.map((s) => s.timesPractised)).toEqual([3, 0])
    await again.remove(saved.id)
    expect(loadLocalSections(sectionsKey(null), storage)).toHaveLength(1)
  })

  it('works in memory when storage is blocked or full', async () => {
    const store = createSectionStore({ storage: blocked })
    expect((await store.load()).sections).toEqual([])
    expect(await store.add(section(1, 2))).toHaveLength(1)
    expect(store.current()).toHaveLength(1)
  })

  it('ignores a corrupt stored list', () => {
    const storage = memoryStorage()
    storage.setItem(sectionsKey(null), '{not json')
    expect(loadLocalSections(sectionsKey(null), storage)).toEqual([])
  })
})

describe('signed in: the account holds them', () => {
  it('lists the account’s sections and keeps a copy on the device', async () => {
    const storage = memoryStorage()
    const remote = fakeRemote([{ ...section(7, 8), id: 'uuid-a' }])
    const store = createSectionStore({ userId: 'u1', remote, storage })
    expect((await store.load()).sections.map((s) => s.id)).toEqual(['uuid-a'])
    expect(loadLocalSections(sectionsKey('u1'), storage).map((s) => s.id)).toEqual(['uuid-a'])
  })

  it('moves guest sections to the account once, without doubling a passage it already has', async () => {
    const storage = memoryStorage()
    const guest = createSectionStore({ storage })
    await guest.add(section(7, 8))
    await guest.add(section(1, 1))
    const remote = fakeRemote([{ ...section(7, 8), id: 'uuid-a' }])
    const store = createSectionStore({ userId: 'u1', remote, storage })
    const { sections } = await store.load()
    expect(sections.map((s) => `${s.first}-${s.last}`)).toEqual(['7-8', '1-1'])
    expect(remote.insert).toHaveBeenCalledTimes(1)
    expect(loadLocalSections(sectionsKey(null), storage)).toEqual([])
  })

  it('moves guest sections once even when two loads overlap, or another tab got there first', async () => {
    const storage = memoryStorage()
    await createSectionStore({ storage }).add(section(1, 1))
    const remote = fakeRemote()
    const store = createSectionStore({ userId: 'u1', remote, storage })
    const [a, b] = await Promise.all([store.load(), store.load()])
    expect(remote.insert).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)

    // Another tab moved this one between our list and our insert: the account's unique index says so.
    await createSectionStore({ storage }).add(section(2, 2))
    const raced = fakeRemote()
    raced.insert.mockImplementationOnce(async (s) => {
      raced.rows.push({ ...s, id: 'uuid-other-tab' })
      throw Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' })
    })
    const result = await createSectionStore({ userId: 'u2', remote: raced, storage }).load()
    expect(result).toMatchObject({ offline: false, sections: [{ id: 'uuid-other-tab', first: 2 }] })
    expect(loadLocalSections(sectionsKey(null), storage)).toEqual([])
  })

  it('writes every change to the account', async () => {
    const remote = fakeRemote()
    const store = createSectionStore({ userId: 'u1', remote, storage: memoryStorage() })
    await store.load()
    const [saved] = await store.add(section(3, 4))
    expect(saved.id).toBe('uuid-1')
    await store.update({ ...saved, masteredAt: 5 })
    expect(remote.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'uuid-1', masteredAt: 5 }))
    await store.remove('uuid-1')
    expect(remote.remove).toHaveBeenCalledWith('uuid-1')
    expect(store.current()).toEqual([])
  })

  it('falls back to the device copy when the account can’t be reached, and says so', async () => {
    const storage = memoryStorage()
    storage.setItem(sectionsKey('u1'), JSON.stringify([{ ...section(5, 6), id: 'uuid-old' }]))
    const remote = fakeRemote()
    remote.list.mockRejectedValueOnce(new Error('offline'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = createSectionStore({ userId: 'u1', remote, storage })
    expect(await store.load()).toMatchObject({ offline: true, sections: [{ id: 'uuid-old' }] })
    errors.mockRestore()
  })

  it('surfaces a failed save instead of pretending it worked', async () => {
    const remote = fakeRemote()
    remote.insert.mockRejectedValueOnce(new Error('permission denied'))
    const store = createSectionStore({ userId: 'u1', remote, storage: memoryStorage() })
    await store.load()
    await expect(store.add(section(1, 2))).rejects.toThrow(/permission/)
    expect(store.current()).toEqual([])
  })
})
