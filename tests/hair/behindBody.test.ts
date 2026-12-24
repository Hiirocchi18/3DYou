import { expect, it } from 'vitest'
import { BONE_COUNT } from '@/body/skeleton'
import { plane } from '@/core/image'
import { behindBody } from '@/hair/behindBody'
import type { Scene } from '@/hair/fromPhoto'
import { POINTS } from '@/hair/strands'
import { bed, model } from './setup'

const neck = model.joints(bed.rest).neck_01

/** A strand from behind the ear down before the shoulder and the chest. */
function strand(): Float32Array {
  const out = new Float32Array(POINTS * 3)
  for (let i = 0; i < POINTS; i++) {
    const p = Float32Array.of(0.11, neck[1] + 0.12 - i * 0.013, neck[2] + Math.min(0.03, i * 0.004))
    bed.field.push(p, 0, 0.01)
    out.set(p, i * 3)
  }
  return out
}

/** The photo shows hair everywhere or a body before it. */
function scene(hair: boolean): Scene {
  const mask = plane(8, 8)
  const front = plane(8, 8)
  mask.data.fill(hair ? 1 : 0)
  front.data.fill(1)
  const view = {
    mask,
    front,
    covers: () => true,
    nearest: () => 1,
    project: (_x: number, _y: number, _z: number, px: number[]) => {
      px.fill(4)
      return 2
    },
  }
  // the camera stands before the person, at the height of the chest
  return { input: { model, rest: bed.rest, matrices: new Float32Array(BONE_COUNT * 16) }, views: [view], field: { at: (x: number, y: number, z: number) => bed.field.at(x, y + neck[1] - 0.1, z + 3) } } as unknown as Scene
}
const seen = (rest: Float32Array) => rest.map((v, i) => v - [0, neck[1] - 0.1, 3][i % 3])

it('takes hair that the body hides over the shoulder, and leaves hair on the chest alone', () => {
  const rest = strand()
  const kept = rest.slice()
  behindBody(scene(true), seen(rest), kept, bed.field)
  expect(kept).toEqual(rest)
  const moved = rest.slice()
  behindBody(scene(false), seen(rest), moved, bed.field)
  const end = POINTS * 3 - 1
  expect(rest[end]).toBeGreaterThan(neck[2])
  expect(moved[end]).toBeLessThan(neck[2] - 0.02)
  expect(moved.slice(0, 3)).toEqual(rest.slice(0, 3))
})
