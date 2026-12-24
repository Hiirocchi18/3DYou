import { describe, expect, it } from 'vitest'
import { soberDark } from '@/bake/dark'

const [W, H] = [30, 30]

/** Cloth of one colour in one light. */
function cloth(own: number[], light: number[]) {
  const three = (c: number[]) => Float32Array.from({ length: W * H * 3 }, (_, o) => c[o % 3])
  return { roll: { columns: W, rows: H }, known: new Uint8Array(W * H).fill(1), label: new Int8Array(W * H), own: three(own), lit: three(light), lab: new Float32Array(W * H * 3) } as never as Parameters<typeof soberDark>[0]
}
const at = 15 * W + 15

describe('dark cloth', () => {
  it('is black when the photo shows it black, however warm the light was', () => {
    const look = cloth([0.004, 0.008, 0.012], [3, 1.5, 1])
    soberDark(look, 0)
    const [r, , b] = look.own.subarray(at * 3)
    expect(b / r).toBeLessThan(1.3)
    // the photo itself stays as it was
    expect(look.own[at * 3] * look.lit[at * 3]).toBeCloseTo(0.012, 5)
  })

  it('stays navy when the photo shows it navy', () => {
    const look = cloth([0.004, 0.006, 0.025], [1, 1, 1])
    soberDark(look, 0)
    expect(look.own[at * 3 + 2]).toBeCloseTo(0.025, 5)
  })

  it('loses the faint tint that a filter gave the blacks', () => {
    const look = cloth([0.003, 0.006, 0.0075], [1, 1, 1])
    soberDark(look, 0)
    expect(look.own[at * 3 + 2] / look.own[at * 3]).toBeLessThan(1.5)
  })

  it('leaves brighter cloth alone', () => {
    const look = cloth([0.1, 0.2, 0.3], [3, 1.5, 1])
    soberDark(look, 0)
    expect(look.own[at * 3 + 2]).toBeCloseTo(0.3, 5)
  })
})
