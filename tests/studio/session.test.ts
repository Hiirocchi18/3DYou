import { beforeEach, describe, expect, it, vi } from 'vitest'
import { newAvatar, wear, type OutfitItem } from '@/avatar/spec'
import { createAvatarStore } from '@/avatar/store'
import type { FittedGarment } from '@/avatar/types'
import { newPose } from '@/motion/fk'
import type { Engine } from '@/studio/engine'
import { StudioSession } from '@/studio/session'
import { createStudioState } from '@/studio/state'
import { averageShape, type Expression } from '@/body/BodyModel'
import { Group, PerspectiveCamera, Vector3 } from 'three/webgpu'
import { madeUpScan } from '../project/setup'

/** What the coat of the photo hides, as one number: the figure is that much slimmer. */
const hidden = vi.hoisted(() => ({ offsets: vi.fn((body: { macros: { weight: number } }, worn: ReadonlySet<string>) => (worn.has('photo:coat') ? null : new Float32Array(9).fill(-body.macros.weight))) }))
vi.mock('@/fit/figure', () => ({ figureOf: (_: unknown, scan: { id: string }) => (scan.id === 'coated' ? { hiders: ['photo:coat'], offsets: hidden.offsets } : null) }))
vi.mock('@/body/measure', () => ({ measureBody: () => ({ height: 1.7, chest: 0.9, waist: 0.7, hips: 0.95, insideLeg: 0.78, shoulders: 0.4 }) }))

interface Fitting {
  items: OutfitItem[]
  signal: AbortSignal
  finish: () => void
  fail: (error: Error) => void
}

/** The engine as a list of what it was asked to do. */
function fakes() {
  const log: string[] = []
  const fittings: Fitting[] = []
  const frames = new Set<(dt: number) => void>()
  const lost = new Set<() => void>()
  const note = (name: string) => vi.fn((..._: unknown[]) => void log.push(name))
  const stage = {
    canvas: { clientWidth: 800, clientHeight: 900 }, camera: new PerspectiveCamera(),
    show: note('show'), setScene: note('light'), dispose: note('dispose stage'), still: vi.fn(), record: vi.fn(async () => new Blob()),
    onFrame: (f: (dt: number) => void) => (frames.add(f), () => frames.delete(f)),
    onLost: (f: () => void) => (lost.add(f), () => lost.delete(f)),
  }
  const view = {
    root: new Group(), rig: {}, basePositions: new Float32Array(9), skin: {}, ready: Promise.resolve(),
    setShape: note('shape'), setScan: note('scan'), setLook: note('look'), setHair: note('hair object'), setScalp: note('scalp'), setGarments: note('garments'), garmentMesh: () => null, apply: note('apply'), shaded: async () => undefined,
  }
  const performer = {
    playing: true, time: 0, duration: 2, setRig: note('rig'), setLife: note('life'), setAdjust: note('adjust'), setSpeed: note('speed'), seek: note('seek'), finish: vi.fn(), lookAt: vi.fn(), wear: vi.fn(),
    play: vi.fn(async (id: string) => void log.push(`play ${id}`)), hold: vi.fn(async () => void log.push('hold')), hand: vi.fn(async (side: string, id: string | null) => void log.push(`hand ${side} ${id}`)),
    update: () => ({ pose: newPose(), face: {}, gaze: { yaw: 0, pitch: 0 }, planted: { l: true, r: true } }),
  }
  const hair = { object: {}, setSpec: vi.fn(async () => void log.push('hair')), setBody: note('hair body'), setGarments: vi.fn(async () => {}), update: vi.fn(), dispose: note('dispose hair'), onScalp: null }
  const fitOutfit = (items: OutfitItem[], _: unknown, { signal }: { signal: AbortSignal }) =>
    new Promise<FittedGarment[]>((resolve, reject) => {
      log.push(`fit ${items.map((i) => i.garment).join('+')}`)
      signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))
      fittings.push({ items, signal, fail: reject, finish: () => resolve(items.map((i) => ({ id: i.garment, parts: [] }) as unknown as FittedGarment)) })
    })
  const engine = {
    stage: async () => stage, body: async () => ({ shape: () => new Float32Array(9) }), view: () => view, performer: () => performer, hair: () => hair,
    fitOutfit, followBody: note('follow'), soleDepth: () => 0.03, cloth: () => ({ active: false, parts: [] }),
  } as unknown as Engine
  return { engine, log, fittings, stage, view, performer, hair, lost, frame: (dt = 0.016) => frames.forEach((f) => f(dt)) }
}

const tick = () => vi.advanceTimersByTimeAsync(0)
let f: ReturnType<typeof fakes>
let store: ReturnType<typeof createAvatarStore>
let status: ReturnType<typeof createStudioState>

async function open() {
  const opening = StudioSession.open({} as HTMLCanvasElement, { engine: f.engine, store, status })
  await tick()
  f.fittings.at(-1)?.finish()
  await tick()
  const session = await opening
  f.log.length = 0
  return session
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  f = fakes()
  store = createAvatarStore()
  store.setState({ spec: { ...newAvatar(), outfit: [wear('classic-tee')] } })
  status = createStudioState()
})

const change = (key: string, recipe: Parameters<ReturnType<typeof store.getState>['edit']>[1], done = true) => {
  store.getState().edit(key, recipe, done)
  f.frame()
}

describe('a session', () => {
  it('takes no picture before the clothes are on', async () => {
    const session = await open()
    f.stage.still.mockImplementation(async () => (f.log.push('picture'), new Blob()))
    store.getState().edit('outfit', () => ({ outfit: [wear('hoodie')] }))
    const picture = session.still({ width: 10, height: 10 })
    await vi.advanceTimersByTimeAsync(500)
    expect(f.log).not.toContain('picture')
    f.fittings.at(-1)!.finish()
    await tick()
    await picture
    expect(f.log.indexOf('garments')).toBeGreaterThan(-1)
    expect(f.log.indexOf('picture')).toBeGreaterThan(f.log.indexOf('garments'))
  })

  it('takes pictures with open eyes', async () => {
    const session = await open()
    f.performer.update = () => ({ pose: newPose(), face: { eyeBlinkLeft: 1, eyeBlinkRight: 1, jawOpen: 0.3 }, gaze: { yaw: 0, pitch: 0 }, planted: { l: true, r: true } })
    const face = () => ({ ...(f.view.apply.mock.lastCall?.[0] as { face: Expression }).face })
    f.frame()
    expect(face().eyeBlinkLeft).toBe(1)
    let seen: Expression = {}
    f.stage.still.mockImplementation(async () => {
      seen = face()
      return new Blob()
    })
    await session.still({ width: 10, height: 10 })
    expect(seen).toEqual({ eyeBlinkLeft: 0, eyeBlinkRight: 0, jawOpen: 0.3 })
    f.frame()
    expect(face().eyeBlinkLeft).toBe(1)
  })

  it('opens dressed, raised by its soles', async () => {
    await open()
    f.frame()
    expect(f.view.root.position.y).toBeCloseTo(0.03)
    expect(Object.values(status.getState().parts).every((p) => p.state === 'ready')).toBe(true)
  })

  it('does nothing when nothing changed, and only what a change needs', async () => {
    await open()
    f.frame()
    expect(f.log).toEqual(['apply'])
    f.log.length = 0
    change('scene', ({ scene }) => ({ scene: { ...scene, exposure: 1 } }))
    expect(f.log).toEqual(['light', 'apply'])
    f.log.length = 0
    change('skin', ({ skin }) => ({ skin: { ...skin, shine: 1 } }))
    expect(f.log).toEqual(['look', 'apply'])
  })

  it('takes clothes along with a body slider and cuts them once it rests', async () => {
    await open()
    for (let i = 0; i < 10; i++) {
      change('body', () => ({ body: { ...averageShape(), details: { a: i / 10 } } }), i === 9)
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(f.log.filter((l) => l === 'follow')).toHaveLength(10)
    expect(f.log.filter((l) => l.startsWith('fit'))).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(400)
    expect(f.log.filter((l) => l.startsWith('fit'))).toHaveLength(1)
  })

  describe('with a coat in the photo', () => {
    const residual = new Float32Array(9).fill(0.5)
    const shapes = () => (f.view.setShape.mock.calls as [{ macros: { weight: number } }, Float32Array][]).map(([, offsets]) => offsets)
    const finish = async () => {
      await vi.advanceTimersByTimeAsync(400)
      f.fittings.at(-1)!.finish()
      await tick()
    }
    beforeEach(() => {
      const scan = { ...madeUpScan('coated'), residual }
      store.setState({ scan, spec: { ...newAvatar(), body: { ...averageShape(), macros: { ...averageShape().macros, weight: 0.75 } }, outfit: [wear('photo:coat'), wear('straight-jeans')] } })
    })

    it('shows the body of the photo as long as the coat is on', async () => {
      await open()
      expect(shapes().every((offsets) => offsets === residual)).toBe(true)
      change('shoes', ({ outfit }) => ({ outfit: [...outfit, wear('low-tops')] }))
      await finish()
      expect(shapes().every((offsets) => offsets === residual)).toBe(true)
    })

    it('shows the figure with the first picture without it, and the body of the photo when it is on again', async () => {
      await open()
      f.view.setShape.mockClear()
      change('outfit', () => ({ outfit: [wear('classic-tee'), wear('straight-jeans')] }))
      // the coat is still on
      expect(f.view.setShape).not.toHaveBeenCalled()
      await finish()
      expect(Array.from(shapes().at(-1)!)).toEqual(Array(9).fill(-0.25))
      expect(f.log.indexOf('shape')).toBeLessThan(f.log.indexOf('garments'))
      f.log.length = 0
      store.getState().undo()
      f.frame()
      await finish()
      expect(shapes().at(-1)).toBe(residual)
      expect(f.log.filter((l) => l === 'garments')).toHaveLength(1)
    })

    it('takes the figure along with the sliders of the body', async () => {
      await open()
      change('outfit', () => ({ outfit: [wear('classic-tee')] }))
      await finish()
      change('body', ({ body }) => ({ body: { ...body, macros: { ...body.macros, weight: 0.25 } } }))
      expect(Array.from(shapes().at(-1)!)).toEqual(Array(9).fill(0.25))
    })
  })

  it('cancels a fitting that is out of date', async () => {
    await open()
    change('a', () => ({ outfit: [wear('hoodie')] }))
    await tick()
    const old = f.fittings.at(-1)!
    change('b', () => ({ outfit: [wear('sundress')] }))
    expect(old.signal.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(400)
    expect(f.fittings.at(-1)!.items[0].garment).toBe('sundress')
    f.fittings.at(-1)!.finish()
    await tick()
    expect(f.view.setGarments).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'sundress' })])
    expect(status.getState().parts.outfit.state).toBe('ready')
  })

  it('wears the rest when one garment is broken, and does not try for ever', async () => {
    await open()
    change('a', () => ({ outfit: [wear('hoodie'), wear('sundress')] }))
    for (let i = 0; i < 12; i++) {
      await vi.advanceTimersByTimeAsync(300)
      const now = f.fittings.at(-1)!
      if (now.items.some((x) => x.garment === 'sundress')) now.fail(new Error('404'))
      else now.finish()
    }
    expect(f.view.setGarments).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'hoodie' })])
    // and hands rest on it
    expect(f.performer.wear).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'hoodie' })])
    expect(status.getState().message?.tone).toBe('warn')
    const { length } = f.fittings
    await vi.advanceTimersByTimeAsync(3000)
    expect(f.fittings).toHaveLength(length)
  })

  it('reports a hair style that fails and goes on', async () => {
    await open()
    f.hair.setSpec.mockRejectedValueOnce(new Error('404'))
    change('hair', ({ hair }) => ({ hair: { ...hair, style: 'bob' } }))
    await tick()
    expect(status.getState().parts.hair.state).toBe('failed')
    change('hair', ({ hair }) => ({ hair: { ...hair, style: 'pixie' } }))
    await tick()
    expect(status.getState().parts.hair.state).toBe('ready')
  })

  it('plays clips, holds poses and moves hands', async () => {
    await open()
    change('clip', ({ motion }) => ({ motion: { ...motion, clip: 'walk' } }))
    expect(f.log).toContain('play walk')
    change('clip', ({ motion }) => ({ motion: { ...motion, clip: 'pose', adjust: { hip: [0, 1, 0] } } }))
    expect(f.log).toContain('hold')
    change('hand', ({ motion }) => ({ motion: { ...motion, hands: { l: 'fist', r: null } } }))
    expect(f.log).toContain('hand l fist')
    expect(f.log).not.toContain('hand r null')
  })

  it('welcomes a portrait as a portrait, and everybody else as a whole', async () => {
    const session = await open()
    const shots: string[] = []
    const camera = { width: 1000, height: 1000, focal: 1600, cx: 500, cy: 500, position: [0, 1.5, 1.1], rotation: [0, 0, 0, 1] }
    Object.assign(f.view, { photoCamera: camera, landmarks: () => ({ floor: 0, top: 1.7, halfWidth: 0.4, centre: new Vector3(), chin: new Vector3(0.1, 1.45, 0.05) }) })
    Object.assign(f.stage, { show: (shot: string) => shots.push(shot) })
    store.setState({ scan: madeUpScan(), spec: { ...store.getState().spec, motion: { ...store.getState().spec.motion, clip: 'photo' } } })
    session.welcome()
    expect(status.getState().shot).toBe('photo')
    // the button for the whole figure keeps its word
    session.show('full')
    expect(status.getState().shot).toBe('full')
    camera.position = [0, 0.85, 4]
    session.welcome()
    expect(status.getState().shot).toBe('full')
    expect(shots).toEqual(['photo', 'full', 'photo'])
  })

  it('looks at the hand that moves, not at the other one', async () => {
    const session = await open()
    const [left, right] = [new Vector3(0.4, 0.9, 0), new Vector3(-0.4, 0.9, 0)]
    const seen: { hands: Vector3[]; bodyTurn: number }[] = []
    Object.assign(f.view, { landmarks: () => ({ hands: [left, right], bodyTurn: 0.2 }) })
    Object.assign(f.stage, { show: (_: string, view: { landmarks(): (typeof seen)[number] }) => seen.push(view.landmarks()) })
    for (const side of ['l', 'r', 'both'] as const) session.showHand(side)
    expect(seen.map((l) => l.hands[0].x)).toEqual([0.4, -0.4, -0.4])
    // from the left of the body for the left hand, and as far to the right for the other
    expect(seen.map((l) => l.bodyTurn + 0.75 - 0.2)).toEqual([0.75, expect.closeTo(-0.75), expect.closeTo(-0.75)])
    expect(seen.every((l) => l.hands[0].distanceTo(l.hands[1]) > 1)).toBe(true)
    left.x = -0.2
    session.showHand('both')
    expect(seen.at(-1)?.hands).toEqual([left, right])
  })

  it('stops posing when undo leads back to a movement', async () => {
    await open()
    change('pose start', ({ motion }) => ({ motion: { ...motion, clip: 'pose', adjust: { hip: [0, 1, 0] } } }))
    status.setState({ posing: true })
    change('pose head', ({ motion }) => ({ motion: { ...motion, adjust: { ...motion.adjust, head: [0, 0.2, 0] } } }))
    expect(status.getState().posing).toBe(true)
    store.getState().undo()
    store.getState().undo()
    f.frame()
    expect(status.getState().posing).toBe(false)
  })

  it('tells when the graphics device is gone, and stops completely when disposed', async () => {
    const session = await open()
    f.lost.forEach((l) => l())
    expect(status.getState().phase).toBe('lost')
    session.dispose()
    session.dispose()
    expect(f.log.filter((l) => l === 'dispose stage')).toHaveLength(1)
    f.log.length = 0
    change('scene', ({ scene }) => ({ scene: { ...scene, exposure: 2 } }))
    expect(f.log).toEqual([])
  })

  it('leaves nothing behind when the page changes its mind while loading', async () => {
    const abort = new AbortController()
    const opening = StudioSession.open({} as HTMLCanvasElement, { engine: f.engine, store, status, signal: abort.signal })
    abort.abort()
    await expect(opening).rejects.toThrow()
    expect(f.log).toContain('dispose stage')
  })
})
