import { beforeEach, describe, expect, it } from 'vitest'
import { createAvatarStore, differs, patch, useAvatar } from '@/avatar/store'
import { newAvatar } from '@/avatar/spec'

let clock = 0
let store = createAvatarStore(() => clock)
const shine = (v: number, done = true) => store.getState().edit('skin.shine', ({ skin }) => ({ skin: { ...skin, shine: v } }), done)

beforeEach(() => {
  clock = 0
  store = createAvatarStore(() => clock)
})

describe('history', () => {
  it('makes one step of a drag', () => {
    const before = store.getState().spec
    for (let i = 1; i <= 20; i++) {
      clock += 900
      shine(i / 40, i === 20)
    }
    expect(store.getState().past).toHaveLength(1)
    store.getState().undo()
    expect(store.getState().spec).toBe(before)
    store.getState().redo()
    expect(store.getState().spec.skin.shine).toBe(0.5)
  })

  it('makes one step of quick presses on one control, and two of slow ones', () => {
    shine(0.1)
    clock += 200
    shine(0.2)
    expect(store.getState().past).toHaveLength(1)
    clock += 2000
    shine(0.3)
    expect(store.getState().past).toHaveLength(2)
  })

  it('keeps changes to different things apart', () => {
    shine(0.1)
    store.getState().edit('name', () => ({ name: 'Other' }))
    expect(store.getState().past).toHaveLength(2)
  })

  it('ignores a change to the same value, and closes the drag with it', () => {
    const { shine: now } = store.getState().spec.skin
    shine(now)
    expect(store.getState().past).toHaveLength(0)
    shine(0.9, false)
    shine(0.9, true)
    expect(store.getState().open?.done).toBe(true)
    expect(store.getState().past).toHaveLength(1)
  })

  it('remembers more than a hundred steps, and not without end', () => {
    for (let i = 0; i < 500; i++) store.getState().edit(`name ${i}`, () => ({ name: `n${i}` }))
    const { length } = store.getState().past
    expect(length).toBeGreaterThanOrEqual(100)
    expect(length).toBeLessThanOrEqual(200)
    for (let i = 0; i < 100; i++) store.getState().undo()
    expect(store.getState().spec.name).toBe('n399')
  })

  it('drops what was undone when something new is done', () => {
    shine(0.1)
    store.getState().undo()
    store.getState().edit('name', () => ({ name: 'New way' }))
    expect(store.getState().future).toHaveLength(0)
  })

  it('shares the sections that did not change', () => {
    const { body } = store.getState().spec
    shine(0.1)
    expect(store.getState().spec.body).toBe(body)
  })
})

describe('the way back', () => {
  it('restores one section and leaves the others', () => {
    shine(0.9)
    store.getState().edit('scene', ({ scene }) => ({ scene: { ...scene, light: 'neon' } }))
    store.getState().restore('skin')
    const { spec, home } = store.getState()
    expect(differs(spec, home, 'skin')).toBe(false)
    expect(spec.scene.light).toBe('neon')
    store.getState().restore()
    expect(differs(store.getState().spec, home)).toBe(false)
    store.getState().undo()
    expect(store.getState().spec.scene.light).toBe('neon')
  })

  it('starts a fresh history for another project', () => {
    shine(0.9)
    store.getState().load({ id: 'b', spec: newAvatar(), home: newAvatar() })
    expect(store.getState()).toMatchObject({ id: 'b', scan: null, hair: {}, past: [], future: [] })
  })
})

it('patches one section of the open avatar', () => {
  patch('hair', { volume: 0.4 })
  expect(useAvatar.getState().spec.hair.volume).toBe(0.4)
  expect(useAvatar.getState().past).toHaveLength(1)
})
