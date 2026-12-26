import { describe, expect, it } from 'vitest'
import { averageShape } from '@/body/BodyModel'
import { BONE } from '@/body/skeleton'
import { plane } from '@/core/image'
import { dot, sub, unit } from '@/core/vec'
import { fitBody } from '@/fit/body'
import { Human } from '@/fit/human'
import { startPose } from '@/fit/start'
import type { Reading, View } from '@/photo/types'
import { camera, person, PPM } from './standing'
import { loadBody } from '../wardrobe/setup'

const SIZE = 128
/** A portrait: the photo ends below the shoulders. */
const photo = { width: camera.width, height: 560 }

/** Head and shoulders as a cut-out in front of nothing. */
function view(): View {
  const crop = { cx: 500, cy: 280, half: 500 }
  const [person, none] = [plane(SIZE, SIZE), plane(SIZE, SIZE)]
  for (let v = 0; v < SIZE; v++)
    for (let u = 0; u < SIZE; u++) {
      const [x, y] = [((u + 0.5) / SIZE) * 1000, ((v + 0.5) / SIZE) * 1000 - 220]
      person.data[v * SIZE + u] = y < photo.height && (Math.hypot(x - 500, y - 350) < 60 || (Math.abs(x - 500) < 125 && y > 440)) ? 1 : 0
    }
  const classes = { background: none, hair: none, bodySkin: none, faceSkin: none, other: none, clothes: person }
  return { crop, size: SIZE, image: { width: SIZE, height: SIZE, data: new Uint8ClampedArray(SIZE * SIZE * 4) }, matte: person, classes, normals: { width: SIZE, height: SIZE, data: new Float32Array(SIZE * SIZE * 3) } } as unknown as View
}

describe('an arm below the edge of a portrait', () => {
  it('hangs beside the body although the network has the hand at the throat', async () => {
    const model = await loadBody()
    const pose = person([0.26, -0.22, -0.1], [0.05, -0.45, -0.2])
    for (const [i, visibility] of [[13, 0.5], [14, 0.03], [15, 0.16], [16, 0.01], [17, 0.1], [18, 0.01], [19, 0.1], [20, 0.01], [21, 0.1], [22, 0.01], [23, 0.04], [24, 0.05], [25, 0.01], [26, 0.01], [27, 0.01], [28, 0.01]]) pose[i].visibility = visibility
    for (const [i, x] of [[2, 0.03], [5, -0.03]]) pose[i] = { x: camera.cx + x * PPM, y: camera.cy - 0.72 * PPM, world: [x, -0.72, -0.1], visibility: 1 }
    expect(pose[13].y).toBeGreaterThan(photo.height)
    expect(pose[15].y).toBeLessThan(photo.height)
    const body = view()
    const reading = { ...photo, pose, face: null, hands: { l: null, r: null }, body, head: body, focal: camera.focal / 1000 } as unknown as Reading
    const { world } = fitBody(model, reading, { start: averageShape(), height: null, rounds: 1 }).state
    for (const s of ['l', 'r']) {
      const [shoulder, elbow, hand] = [`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`].map((bone) => world.p[BONE[bone]])
      const down = (a: number[], b: number[]) => (a[1] - b[1]) / Math.hypot(...a.map((v, c) => v - b[c]))
      // both parts of the arm point to the ground
      expect(down(shoulder, elbow)).toBeGreaterThan(0.93)
      expect(down(elbow, hand)).toBeGreaterThan(0.93)
    }
  })
})

describe('an arm that hangs straight', () => {
  it('is as straight in the fit, though the elbows of the body at rest are bent', async () => {
    const model = await loadBody()
    const human = new Human(model, averageShape())
    const { rig, joints } = human.evaluate(Float64Array.from(human.knobs, (k) => k.prior))
    const way = (a: number[], b: number[]) => b.map((v, c) => (v - a[c]) / Math.hypot(...a.map((w, d) => w - b[d])))
    const bend = (at: number[][]) => {
      const [upper, fore] = [way(at[0], at[1]), way(at[1], at[2])]
      return (Math.acos(upper.reduce((sum, v, c) => sum + v * fore[c], 0)) * 180) / Math.PI
    }
    expect(bend(['upperarm_l', 'lowerarm_l', 'hand_l'].map((name) => joints[name]))).toBeGreaterThan(40)
    const world = startPose(rig, person([0.24, -0.24, 0], [0.29, 0.01, -0.02]), [0, 0, -3])
    const fitted = human.evaluate(human.encode(world, [0, 0, -3])).world.p
    expect(bend(['upperarm_l', 'lowerarm_l', 'hand_l'].map((bone) => fitted[BONE[bone]]))).toBeLessThan(8)
  })

  it('goes on hanging when the trunk leans to the side after all', async () => {
    const model = await loadBody()
    const human = new Human(model, averageShape())
    const pose = person([0.2, -0.22, 0], [0.2, 0.02, -0.02])
    const x = human.encode(startPose(human.evaluate(Float64Array.from(human.knobs, (k) => k.prior)).rig, pose, [0, 0, -3]), [0, 0, -3])
    const [upper, fore] = ['upperarm_l', 'lowerarm_l']
    const hangs = human.evaluate(x).world
    const plain = new Map([upper, fore].map((bone) => [bone, hangs.q[BONE[bone]]]))
    const down = ({ p }: typeof hangs) => unit(sub(p[BONE.hand_l], p[BONE[upper]]))
    const before = down(hangs)
    x[human.at('pelvis.z')] += 0.4
    // the arm swings with the trunk, and then hangs as before
    expect(dot(down(human.evaluate(x).world), before)).toBeLessThan(0.95)
    expect(dot(down(human.evaluate(human.turned(x, plain)).world), before)).toBeGreaterThan(0.9999)
  })
})
