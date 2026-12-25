import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newAvatar } from '@/avatar/spec'
import { createAvatarStore } from '@/avatar/store'
import type { Scan } from '@/avatar/types'
import type { Project } from '@/project'
import { keepBefore, losesWork, Saver, useSaving } from '@/studio/autosave'
import { services } from '@/studio/services'
import type { StudioSession } from '@/studio/session'
import { useStudio } from '@/studio/state'

/** Stands in for the database that all tabs share. */
const kept = new Map<string, { at: number; name: string; picture?: boolean }>()
let clock = 1000
const project = services.project
const spec = newAvatar()

beforeEach(() => {
  vi.useFakeTimers()
  kept.clear()
  useStudio.setState({ message: null })
  const fake = {
    lastSaved: async (id: string) => kept.get(id)?.at ?? null,
    saveLocal: async (p: Project) => {
      kept.set(p.id, { at: ++clock, name: p.spec.name, picture: p.thumbnail !== null })
      return { saved: clock }
    },
  }
  services.project = async () => fake as unknown as Awaited<ReturnType<typeof project>>
})
afterEach(() => {
  vi.useRealTimers()
  services.project = project
})

const open = (id: string, scan: Scan | null = null, session: StudioSession | null = null) => {
  const store = createAvatarStore()
  store.getState().load({ id, spec: { ...spec, name: 'Robin' }, home: spec, scan })
  return { store, saver: new Saver(store, () => session) }
}
const rename = (store: ReturnType<typeof open>['store'], name: string) => store.getState().edit('name', () => ({ name }))

describe('saving by itself', () => {
  it('keeps an avatar from a photo before anything is changed', async () => {
    const { saver } = open('a', {} as Scan)
    saver.first()
    await vi.advanceTimersByTimeAsync(3000)
    expect([...kept.keys()]).toEqual(['a'])
    expect(useSaving.getState().save.state).toBe('saved')
    saver.dispose()
  })

  it('is done before the picture for the list, which can take a minute', async () => {
    const still = vi.fn(() => new Promise((resolve) => setTimeout(() => resolve(new Blob(['picture'])), 60_000)))
    const { saver } = open('slow', {} as Scan, { still, stage: { quality: 'low' } } as unknown as StudioSession)
    saver.first()
    await vi.advanceTimersByTimeAsync(3000)
    expect(kept.has('slow')).toBe(true)
    expect(useSaving.getState().save.state).toBe('saved')
    expect(kept.get('slow')?.picture).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(kept.get('slow')?.picture).toBe(true)
    expect(useSaving.getState().save.state).toBe('saved')
    expect(still).toHaveBeenCalledTimes(1)
    saver.dispose()
  })

  it('leaves an untouched example alone', async () => {
    const { saver } = open('b')
    saver.first()
    await vi.advanceTimersByTimeAsync(3000)
    expect(kept.size).toBe(0)
    saver.dispose()
  })

  it('never erases what another tab saved', async () => {
    const { store, saver } = open('c')
    await saver.save()
    kept.set('c', { at: ++clock, name: 'From the other tab' })
    rename(store, 'Kim')
    await vi.advanceTimersByTimeAsync(3000)
    expect(kept.get('c')?.name).toBe('From the other tab')
    expect([...kept.values()].map((p) => p.name)).toContain('Kim 2')
    expect(store.getState().id).not.toBe('c')
    expect(useStudio.getState().message?.text).toMatch(/another tab/)
    // from here on it is a project like any other
    rename(store, 'Kim')
    await vi.advanceTimersByTimeAsync(3000)
    expect(kept.size).toBe(2)
    expect(useSaving.getState().save.state).toBe('saved')
    saver.dispose()
  })
})

describe('the picture of a project', () => {
  it('is made rarely where drawing is slow', async () => {
    for (const [slow, pictures] of [[10, 2], [15_000, 1]]) {
      const still = vi.fn(() => new Promise((resolve) => setTimeout(() => resolve(new Blob()), slow)))
      const { store, saver } = open(`p${slow}`, null, { still, stage: { quality: 'high' } } as unknown as StudioSession)
      rename(store, 'One')
      await vi.advanceTimersByTimeAsync(60_000)
      rename(store, 'Two')
      await vi.advanceTimersByTimeAsync(30_000)
      expect(still).toHaveBeenCalledTimes(pictures)
      // nor does the button for saving wait for a slow one again
      const project = saver.project(true)
      await vi.advanceTimersByTimeAsync(20_000)
      await project
      expect(still).toHaveBeenCalledTimes(slow > 5000 ? 1 : pictures + 1)
      saver.dispose()
    }
  })
})

describe('leaving', () => {
  it('asks only when something would be lost', () => {
    expect(losesWork({ state: 'never' }, false)).toBe(false)
    expect(losesWork({ state: 'never' }, true)).toBe(true)
    expect(losesWork({ state: 'dirty' }, false)).toBe(true)
    expect(losesWork({ state: 'failed', message: '' }, false)).toBe(true)
    expect(losesWork({ state: 'saved', at: 1 }, true)).toBe(false)
  })
})

describe('before another project is opened', () => {
  const change = async (fails = false) => {
    const { store, saver } = open('open-now')
    if (fails) services.project = async () => Promise.reject(new Error('full'))
    rename(store, 'Robin in red')
    return saver
  }

  it('keeps the newest changes of the one on the stage', async () => {
    const saver = await change()
    await keepBefore(saver, false)
    expect(kept.get('open-now')?.name).toBe('Robin in red')
    saver.dispose()
  })

  it('stops once when that fails, and goes on when asked again', async () => {
    const saver = await change(true)
    await expect(keepBefore(saver, false)).rejects.toThrow(/could not be saved/)
    await expect(keepBefore(saver, false)).resolves.toBeUndefined()
    saver.dispose()
  })
})
