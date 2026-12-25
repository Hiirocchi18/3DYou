import { describe, expect, it } from 'vitest'
import { plane } from '@/core/image'
import { armAtRim, armBeside, handInPocket } from '@/fit/arms'
import { hangUnseen, withoutImagined } from '@/fit/start'
import type { PosePoint, View } from '@/photo/types'

const PPM = 500
const SIZE = 240
const none = { l: null, r: null }
const photo = { width: 800, height: 1200 }
type Place = [number, number]

/** Somebody who faces the camera, metres from the middle of the hips, x right and y down. The left arm is the one in question. */
function person(arm: { elbow: Place; wrist: Place; hand: Place }, seen: { elbow: number; wrist: number }): PosePoint[] {
  const pose = Array.from({ length: 33 }, (): PosePoint => ({ x: 0, y: 0, world: [0, 0, 0], visibility: 1 }))
  const put = (i: number, [x, y]: Place, visibility = 1) => (pose[i] = { x: 400 + x * PPM, y: 600 + y * PPM, world: [x, y, 0], visibility })
  for (const [k, s] of [[0, 1], [1, -1]] as const) {
    put(11 + k, [s * 0.18, -0.5])
    put(23 + k, [s * 0.1, 0])
  }
  put(13, arm.elbow, seen.elbow)
  put(15, arm.wrist, seen.wrist)
  for (const i of [17, 19, 21]) put(i, arm.hand, seen.wrist)
  put(14, [-0.24, -0.25])
  put(16, [-0.24, 0])
  for (const i of [18, 20, 22]) put(i, [-0.24, 0.08])
  return pose
}

/** The photo of a dark coat, and of limbs of cloth: from, to and half their width in metres. `plain` ones are in the cut-out alone. */
function view(limbs: { from: Place; to: Place; wide: number; plain?: boolean }[]): View {
  const [matte, clothes, zero] = [plane(SIZE, SIZE), plane(SIZE, SIZE), plane(SIZE, SIZE)]
  const near = ([x, y]: Place, [ax, ay]: Place, [bx, by]: Place) => {
    const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
    return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay))
  }
  for (let v = 0; v < SIZE; v++)
    for (let u = 0; u < SIZE; u++) {
      const at: Place = [((u + 0.5) * 1200) / SIZE / PPM - 1.2, ((v + 0.5) * 1200) / SIZE / PPM - 1.2]
      const coat = Math.abs(at[0]) < 0.2 && at[1] > -0.55 && at[1] < 0.5
      const [cloth, cut] = [false, true].map((plain) => limbs.some((l) => !!l.plain === plain && near(at, l.from, l.to) < l.wide))
      matte.data[v * SIZE + u] = coat || cloth || cut ? 1 : 0
      clothes.data[v * SIZE + u] = coat || cloth ? 1 : 0
    }
  return { crop: { cx: 400, cy: 600, half: 600 }, size: SIZE, matte, classes: { clothes, bodySkin: zero, faceSkin: zero, hair: zero, other: zero, background: zero } } as unknown as View
}

describe('a raised arm that the network doubts', () => {
  const raised = { elbow: [0.38, -0.25] as Place, wrist: [0.45, -0.5] as Place, hand: [0.46, -0.6] as Place }
  const pose = person(raised, { elbow: 0.29, wrist: 0.59 })

  it('stays where it is when the cut-out shows a forearm there', () => {
    const seen = view([{ from: raised.elbow, to: raised.hand, wide: 0.05, plain: true }])
    expect(armBeside(pose, 'l', seen, PPM)).toBe(true)
    const out = hangUnseen(withoutImagined(pose, none, seen, PPM), none, seen, photo, PPM)
    expect(out[15].world).toEqual(pose[15].world)
    expect(out[15].visibility).toBeGreaterThanOrEqual(0.6)
  })

  it('hangs down when there is only the wall', () => {
    const seen = view([])
    expect(armBeside(pose, 'l', seen, PPM)).toBe(false)
    const out = hangUnseen(withoutImagined(pose, none, seen, PPM), none, seen, photo, PPM)
    expect(out[15].world[1]).toBeGreaterThan(-0.1)
  })

  it('is not proved by the coat behind it', () => {
    const across = person({ elbow: [0.24, -0.25], wrist: [0.05, -0.35], hand: [0, -0.4] }, { elbow: 0.1, wrist: 0.5 })
    expect(armBeside(across, 'l', view([]), PPM)).toBe(false)
  })
})

describe('a hand in a pocket', () => {
  const bent = { elbow: [0.3, -0.22] as Place, wrist: [0.17, -0.03] as Place, hand: [0.14, 0.04] as Place }
  const sleeve = [{ from: [0.18, -0.5] as Place, to: bent.elbow, wide: 0.055 }, { from: bent.elbow, to: bent.wrist, wide: 0.05 }]

  it('is hidden below the cloth, and its arm stays bent', () => {
    const pose = person(bent, { elbow: 0.2, wrist: 0.04 })
    const seen = view(sleeve)
    expect(armAtRim(pose, 'l', seen, photo, PPM)).toBe(true)
    expect(handInPocket(pose, 'l', seen, photo, PPM)).toBe(true)
    expect(hangUnseen(pose, none, seen, photo, PPM)).toBe(pose)
  })

  it('is not one that the network sees, such as a glove in front of the coat', () => {
    expect(handInPocket(person(bent, { elbow: 0.8, wrist: 0.7 }), 'l', view(sleeve), photo, PPM)).toBe(false)
  })

  it('is not one of an arm that is behind the body', () => {
    // the network has it in front of the coat, where no sleeve is
    const hidden = person({ elbow: [0.06, -0.2], wrist: [0.02, 0], hand: [0, 0.05] }, { elbow: 0.1, wrist: 0.02 })
    expect(armAtRim(hidden, 'l', view([]), photo, PPM)).toBe(false)
    expect(handInPocket(hidden, 'l', view([]), photo, PPM)).toBe(false)
  })

  it('says nothing about an arm that the photo cuts off', () => {
    const pose = person(bent, { elbow: 0.2, wrist: 0.04 })
    // the edge of the photo runs through the forearm, or right beside the elbow
    expect(armAtRim(pose, 'l', view(sleeve), { width: 800, height: 580 }, PPM)).toBe(false)
    expect(armAtRim(pose, 'l', view(sleeve), { width: 562, height: 1200 }, PPM)).toBe(false)
  })

  it('is not looked for in people who are seen from the side', () => {
    const pose = person(bent, { elbow: 0.2, wrist: 0.04 })
    for (const [i, x] of [[11, 0.03], [12, -0.03]] as const) pose[i] = { ...pose[i], x: 400 + x * PPM }
    expect(armAtRim(pose, 'l', view(sleeve), photo, PPM)).toBe(false)
  })
})
