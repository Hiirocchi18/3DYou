import { describe, expect, it } from 'vitest'
import { belowFace } from '@/photo/portrait'
import type { PosePoint } from '@/photo/types'

const PPM = 1000
const photo = { width: 1000, height: 800 }

/** The head and the shoulders of somebody in a photo, metres from the chin: x right, y down, z away. `turn` is that of the head. */
function portrait({ shoulders = [[0.17, 0.12], [-0.17, 0.12]], trunk = [0, 0.47, 0], turn = 0, hips = 0.1 }: { shoulders?: number[][]; trunk?: number[]; turn?: number; hips?: number } = {}) {
  const points = new Float32Array(478 * 3)
  const chin = [500, 500]
  const mark = (i: number, across: number, down: number, ahead: number) =>
    points.set([chin[0] + (across * Math.cos(turn) + ahead * Math.sin(turn)) * PPM, chin[1] + down * PPM, (across * Math.sin(turn) - ahead * Math.cos(turn)) * PPM], i * 3)
  mark(10, 0, -0.178, 0)
  mark(152, 0, 0, 0)
  mark(234, -0.07, -0.1, -0.08)
  mark(454, 0.07, -0.1, -0.08)
  mark(1, 0, -0.07, 0.03)
  const pose = Array.from({ length: 33 }, (): PosePoint => ({ x: 500, y: 430, world: [0, -0.6, -0.1], visibility: 1 }))
  const put = (i: number, [x, y, z]: number[], visibility: number) => (pose[i] = { x: chin[0] + x * PPM, y: chin[1] + y * PPM, world: [x, y, z], visibility })
  const middle = [0, 1].map((c) => (shoulders[0][c] + shoulders[1][c]) / 2)
  for (const [k, side] of [[0, 1], [1, -1]] as const) {
    put(11 + k, [...shoulders[k], 0], 0.99)
    for (const i of [13, 15, 17, 19, 21]) put(i + k, [0.02 * side, 0, -0.3], 0.9)
    for (const [i, down] of [[23, 0], [25, 0.4], [27, 0.8], [29, 0.8], [31, 0.8]]) put(i + k, [middle[0] + trunk[0] + 0.1 * side, middle[1] + trunk[1] + down, trunk[2]], hips)
  }
  return { pose, face: { points } }
}
const middle = (pose: PosePoint[], a: number) => [0, 1, 2].map((c) => (pose[a].world[c] + pose[a + 1].world[c]) / 2)
/** Degrees between the trunk and the plumb line. */
const lean = (pose: PosePoint[]) => {
  const [chest, hips] = [middle(pose, 11), middle(pose, 23)]
  return (Math.acos((hips[1] - chest[1]) / Math.hypot(...hips.map((v, c) => v - chest[c]))) * 180) / Math.PI
}

describe('a body that a portrait does not show', () => {
  it('stands upright below the face when the network has a shoulder beside it', () => {
    // one on the brim of a hat, the other at the throat
    const { pose, face } = portrait({ shoulders: [[0.14, -0.13], [0.03, 0.02]], trunk: [0.35, 0.3, 0] })
    const out = belowFace(pose, face, photo)
    expect(lean(pose)).toBeGreaterThan(40)
    expect(lean(out)).toBeLessThan(1)
    const [left, right] = [out[11], out[12]]
    expect(left.x - right.x).toBeCloseTo(0.33 * PPM, 0)
    expect(left.y).toBeCloseTo(right.y, 3)
    expect(left.y).toBeGreaterThan(500 + 0.08 * PPM)
    // hands hang below the elbows, and nobody has seen them
    expect(out[15].world[1]).toBeGreaterThan(out[13].world[1] + 0.2)
    expect(Math.max(...[13, 14, 15, 16, 23, 24].map((i) => out[i].visibility))).toBeLessThan(0.05)
    // metres from the middle of the hips
    expect(Math.hypot(...middle(out, 23))).toBeLessThan(1e-6)
  })

  it('turns with the head, half as far', () => {
    for (const turn of [0.6, -0.6]) {
      const { pose, face } = portrait({ shoulders: [[0.14, -0.13], [0.03, 0.02]], turn })
      const out = belowFace(pose, face, photo)
      const [x, , z] = out[11].world.map((v, c) => v - out[12].world[c])
      expect(Math.atan2(z, x)).toBeCloseTo(turn / 2, 3)
      // the nose is in front of the trunk
      expect(out[0].world[2]).toBeLessThan(middle(out, 11)[2])
    }
  })

  it('does not bow low below shoulders that are seen', () => {
    const { pose, face } = portrait({ trunk: [0, 0.3, 0.36] })
    const out = belowFace(pose, face, photo)
    expect(lean(pose)).toBeGreaterThan(45)
    expect(lean(out)).toBeCloseTo(20, 0)
    expect([11, 12, 13, 15].map((i) => out[i])).toEqual([11, 12, 13, 15].map((i) => pose[i]))
    // the legs come along
    expect(out[27].world[1] - out[23].world[1]).toBeCloseTo(0.8, 5)
  })

  it('is left alone when it stands well, when the photo shows it, and without a face', () => {
    const well = portrait()
    expect(belowFace(well.pose, well.face, photo)).toBe(well.pose)
    const bowing = portrait({ shoulders: [[0.14, -0.13], [0.03, 0.02]], trunk: [0.35, 0.1, 0], hips: 0.9 })
    expect(belowFace(bowing.pose, bowing.face, photo)).toBe(bowing.pose)
    expect(belowFace(well.pose, null, photo)).toBe(well.pose)
  })
})
