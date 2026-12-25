import { describe, expect, it } from 'vitest'
import { plane, type Plane } from '@/core/image'
import { mendCutout, withLimbs } from '@/photo/mend'
import type { Crop, PosePoint, View } from '@/photo/types'

const PPM = 500
const photo = { width: 1200, height: 1500 }
type Place = [number, number]
type Colour = [number, number, number]

/** Somebody who faces the camera, metres from the middle of the hips, x right and y down, with one arm up beside the head. */
const ARM: Place[] = [[0.18, -0.5], [0.4, -0.28], [0.47, -0.52], [0.48, -0.64]]
const MARKS: Record<number, Place> = { 11: ARM[0], 13: ARM[1], 15: ARM[2], 19: ARM[3], 12: [-0.18, -0.5], 14: [-0.17, -0.25], 16: [-0.16, 0], 20: [-0.16, 0.08], 23: [0.1, 0], 24: [-0.1, 0], 25: [0.1, 0.42], 26: [-0.1, 0.42], 27: [0.1, 0.8], 28: [-0.1, 0.8] }
const at = ([x, y]: Place) => ({ x: 600 + x * PPM, y: 750 + y * PPM })
const pose = Array.from({ length: 33 }, (_, i): PosePoint => ({ ...at(MARKS[i] ?? [0, -0.75]), world: [0, 0, 0], visibility: i === 13 ? 0.29 : i in MARKS ? 0.8 : 0.1 }))

const line = ([x, y]: Place, [ax, ay]: Place, [bx, by]: Place) => {
  const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay))
}
const onArm = (p: Place) => Math.min(line(p, ARM[0], ARM[1]), line(p, ARM[1], ARM[2]), line(p, ARM[2], ARM[3]))
const onBody = ([x, y]: Place) => Math.hypot(x, y + 0.75) < 0.11 || (Math.abs(x) < 0.05 && y > -0.7 && y < -0.6) || (Math.abs(x) < 0.21 && y > -0.62 && y < 0.3) || (Math.abs(Math.abs(x) - 0.1) < 0.07 && y >= 0.3 && y < 0.9)

const COAT: Colour = [22, 23, 27]
const WALL: Colour = [66, 50, 45]
const SKIN: Colour = [196, 150, 128]

interface Scene {
  crop?: Crop
  size?: number
  arm?: Colour
  wall?: Colour
  /** Whether the cut-out has the arm, and how surely the network of the classes takes it for the background. */
  whole?: boolean
  behind?: number
  /** Colour of everything around the arm. */
  door?: Colour
}

function view({ crop = { cx: 600, cy: 750, half: 700 }, size = 512, arm = COAT, wall = WALL, whole = false, behind = 0.6, door = wall }: Scene = {}): View & { places: Place[] } {
  const planes = Object.fromEntries(['matte', 'background', 'hair', 'bodySkin', 'faceSkin', 'clothes', 'other'].map((name) => [name, plane(size, size)])) as Record<string, Plane>
  const image = { width: size, height: size, data: new Uint8ClampedArray(size * size * 4) }
  const places: Place[] = []
  let seed = 7
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2
  for (let v = 0; v < size; v++)
    for (let u = 0; u < size; u++) {
      const i = v * size + u
      const p: Place = [(((u + 0.5) / size) * 2 * crop.half + crop.cx - crop.half - 600) / PPM, (((v + 0.5) / size) * 2 * crop.half + crop.cy - crop.half - 750) / PPM]
      places.push(p)
      const [body, limb, head] = [onBody(p), onArm(p) < 0.05, p[1] < -0.63 && Math.hypot(p[0], p[1] + 0.75) < 0.11]
      const by = onArm(p) < 0.11
      const color = head ? SKIN : body ? COAT : limb ? arm : by ? door : wall
      const n = noise() * (body || limb ? 4 : 9)
      image.data.set([color[0] + n, color[1] + n, color[2] + n, 255], i * 4)
      planes.matte.data[i] = body || (whole && limb) ? 1 : 0
      planes.background.data[i] = body ? 0.02 : limb || (door !== wall && by) ? behind : 0.92
      planes[head ? 'faceSkin' : 'clothes'].data[i] = body ? 0.94 : 0.02
    }
  const { matte, ...classes } = planes
  return { crop, size, image, matte, classes, places } as unknown as View & { places: Place[] }
}

const mean = (data: ArrayLike<number>, places: Place[], where: (p: Place) => boolean) => {
  let [sum, count] = [0, 0]
  places.forEach((p, i) => where(p) && ((sum += data[i]), count++))
  return sum / count
}
const sleeve = (p: Place) => onArm(p) < 0.045 && !onBody(p)
const wall = (p: Place) => onArm(p) > 0.075 && !onBody([p[0] * 0.93, p[1]]) && !onBody(p)

describe('a cut-out that lacks an arm', () => {
  const seen = view()
  const mended = mendCutout(seen, view({ crop: { cx: 700, cy: 420, half: 170 }, size: 256 }), pose, photo, PPM)!

  it('gets the black sleeve in front of a dark wall back, and nothing of the wall', () => {
    expect(mean(seen.matte.data, seen.places, sleeve)).toBeLessThan(0.05)
    expect(mean(mended.body.matte.data, seen.places, sleeve)).toBeGreaterThan(0.93)
    expect(mean(mended.body.matte.data, seen.places, wall)).toBeLessThan(0.01)
    expect(mean(mended.body.matte.data, seen.places, onBody)).toBe(1)
    // what was given stays as it is
    expect(mean(seen.matte.data, seen.places, sleeve)).toBeLessThan(0.05)
  })

  it('knows that the sleeve is cloth', () => {
    const { clothes, bodySkin, background } = mended.body.classes
    expect(mean(clothes.data, seen.places, sleeve)).toBeGreaterThan(0.5)
    expect(mean(bodySkin.data, seen.places, sleeve)).toBeLessThan(0.05)
    expect(mean(background.data, seen.places, sleeve)).toBeLessThan(0.06)
  })

  it('has it in the closer look at the head, too', () => {
    const head = view({ crop: { cx: 700, cy: 420, half: 170 }, size: 256 })
    const hand = (p: Place) => sleeve(p) && line(p, ARM[2], ARM[3]) < 0.045
    expect(mean(head.matte.data, head.places, hand)).toBe(0)
    expect(mean(mended.head.matte.data, head.places, hand)).toBeGreaterThan(0.9)
  })

  it('knows bare skin', () => {
    const bare = view({ arm: SKIN, wall: [205, 178, 90] })
    const { classes, matte } = mendCutout(bare, bare, pose, photo, PPM)!.body
    expect(mean(matte.data, bare.places, sleeve)).toBeGreaterThan(0.93)
    expect(mean(classes.bodySkin.data, bare.places, (p) => sleeve(p) && p[0] > 0.27)).toBeGreaterThan(0.5)
  })
})

describe('a cut-out that is right', () => {
  it('stays as it is', () => {
    const whole = view({ whole: true })
    expect(mendCutout(whole, whole, pose, photo, PPM) === null).toBe(true)
  })

  it('does not get what is surely behind the person, although it has the colours of the coat', () => {
    const other = view({ behind: 0.92 })
    expect(mendCutout(other, other, pose, photo, PPM) === null).toBe(true)
  })

  it('does not get a dark thing that is wider than an arm', () => {
    const thing = view({ door: COAT, behind: 0.8 })
    expect(mendCutout(thing, thing, pose, photo, PPM) === null).toBe(true)
  })
})

describe('the part of the photo that is looked at', () => {
  const box: [number, number, number, number] = [480, 310, 710, 1210]
  it('has room for a hand that only the pose network sees', () => {
    const [left, top, right, bottom] = withLimbs(box, pose, photo, PPM)
    expect(right).toBeGreaterThan(at(ARM[3]).x + 40)
    expect([left, top, bottom]).toEqual([box[0], box[1], box[3]])
  })

  it('stays as it is when the network only guesses', () => {
    const guessed = pose.map((p, i) => (i === 15 || i === 19 ? { ...p, visibility: 0.3 } : p))
    expect(withLimbs(box, guessed, photo, PPM)).toEqual(box)
  })
})
