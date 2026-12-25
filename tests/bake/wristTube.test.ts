import { describe, expect, it } from 'vitest'
import { AROUND, CELL, ROWS, tubeOf } from '@/bake/wristTube'
import { SKIN_VERTS } from '@/body/BodyModel'
import { BONES, type Joints } from '@/body/skeleton'

/** A forearm along x, 28 mm thick, whose flesh lies `aside` metres beside the bone. */
function forearm(aside: number) {
  const [ROUND, RINGS] = [16, 14]
  const rest = new Float32Array(SKIN_VERTS * 3).fill(9)
  const skinBones = new Uint16Array(SKIN_VERTS * 4).fill(0)
  const skinWeights = new Float32Array(SKIN_VERTS * 4)
  const triangles: number[] = []
  for (let r = 0; r < RINGS; r++)
    for (let c = 0; c < ROUND; c++) {
      const [v, a] = [r * ROUND + c, (c / ROUND) * 2 * Math.PI]
      rest.set([0.3 + r * 0.02, 1 + 0.028 * Math.cos(a), aside + 0.028 * Math.sin(a)], v * 3)
      skinBones[v * 4] = BONES.indexOf('lowerarm_l')
      skinWeights[v * 4] = 1
      if (r + 1 < RINGS) {
        const next = r * ROUND + ((c + 1) % ROUND)
        triangles.push(v, next, v + ROUND, next, next + ROUND, v + ROUND)
      }
    }
  const joints = { lowerarm_l: [0.26, 1, 0], hand_l: [0.5, 1, 0] } as unknown as Joints
  return tubeOf({ skinBones, skinWeights }, rest, triangles, joints, 'l')
}

describe('the forearm laid out flat', () => {
  it('has no hole, also when the bone lies at the edge of the flesh', () => {
    for (const aside of [0, 0.024, 0.034]) {
      const { radius } = forearm(aside)
      const near = radius.subarray(0, Math.round(0.14 / CELL) * AROUND)
      expect(near.every((r) => r > 0.02 && r < 0.035)).toBe(true)
    }
    expect(ROWS * CELL).toBeGreaterThan(0.14)
  })
})
