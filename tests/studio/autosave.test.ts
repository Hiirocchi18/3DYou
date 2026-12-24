import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newAvatar } from '@/avatar/spec'
import { createAvatarStore } from '@/avatar/store'
import type { Scan } from '@/avatar/types'
import type { Project } from '@/project'
import { losesWork, Saver, useSaving } from '@/studio/autosave'
import { services } from '@/studio/services'
import { useStudio } from '@/studio/state'

/** Stands in for the database that all tabs share. */
const kept = new Map<string, { at: number; name: string }>()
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
      kept.set(p.id, { at: ++clock, name: p.spec.name })
      return { saved: clock }
    },
  }
  services.project = async () => fake as unknown as Awaited<ReturnType<typeof project>>
})
afterEach(() => {
  vi.useRealTimers()
  services.project = project
})

const open = (id: string, scan: Scan | null = null) => {
  const store = createAvatarStore()
  store.getState().load({ id, spec: { ...spec, name: 'Robin' }, home: spec, scan })
  return { store, saver: new Saver(store, () => null) }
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

describe('leaving', () => {
  it('asks only when something would be lost', () => {
    expect(losesWork({ state: 'never' }, false)).toBe(false)
    expect(losesWork({ state: 'never' }, true)).toBe(true)
    expect(losesWork({ state: 'dirty' }, false)).toBe(true)
    expect(losesWork({ state: 'failed', message: '' }, false)).toBe(true)
    expect(losesWork({ state: 'saved', at: 1 }, true)).toBe(false)
  })
})
