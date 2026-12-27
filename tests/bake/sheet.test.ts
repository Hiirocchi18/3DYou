import { describe, expect, it } from 'vitest'
import { sheetOf } from '@/bake/sheet'
import type { Shell } from '@/fit/shell'

/** A flat piece of shell, `N` points wide and tall, 7 mm apart. */
const N = 30
const STEP = 0.007
const at = (c: number, r: number) => r * N + c

function flat(): { shell: Shell; body: Float32Array } {
  const quads: number[] = []
  const triangles: number[] = []
  for (let r = 0; r < N - 1; r++)
    for (let c = 0; c < N - 1; c++) {
      const [a, b, d, e] = [at(c, r), at(c + 1, r), at(c + 1, r + 1), at(c, r + 1)]
      quads.push(a, b, d, e)
      triangles.push(a, b, d, a, d, e)
    }
  const body = Float32Array.from({ length: N * N * 3 }, (_, i) => (i % 3 === 2 ? 0 : STEP * (i % 3 ? ((i / 3 / N) | 0) : ((i / 3) | 0) % N)))
  return { shell: { count: N * N, quads: Uint32Array.from(quads), triangles: Uint32Array.from(triangles) } as Shell, body }
}

describe('the sheet a garment is cut out of', () => {
  const { shell, body } = flat()
  // a slanted neckline: the mesh can only follow it in steps
  const on = Uint8Array.from({ length: N * N }, (_, v) => ((v / N) | 0) + (v % N) * 0.6 < 20 ? 1 : 0)
  const HIGH = 0.009
  const beside = (v: number) => [v - 1, v + 1, v - N, v + N].filter((n) => n >= 0 && n < N * N)
  // the outermost points of the cloth have dropped to the skin here and there
  const shape = body.map((x, i) => (i % 3 === 2 && on[(i / 3) | 0] && !(beside((i / 3) | 0).some((n) => !on[n]) && i % 4 < 2) ? HIGH : x))
  const sheet = sheetOf(shell, body, shape, on)
  const height = (points: Float32Array, v: number) => points[v * 3 + 2]

  it('goes on beyond the edge at the height of the cloth', () => {
    for (let v = 0; v < N * N; v++) {
      const [c, r] = [v % N, (v / N) | 0]
      if (c < 2 || r < 2 || c > N - 3 || r > N - 3) continue
      if (on[v] || beside(v).some((n) => on[n])) expect(height(sheet, v)).toBeCloseTo(HIGH, 3)
    }
    // it was a step before
    expect(Math.min(...Array.from(on, (yes, v) => (yes ? height(shape, v) : HIGH)))).toBe(0)
  })

  it('leaves everything else alone', () => {
    for (let v = 0; v < N * N; v++) if (((v / N) | 0) + (v % N) * 0.6 > 27) expect(height(sheet, v)).toBe(0)
    const all = sheetOf(shell, body, shape, new Uint8Array(N * N).fill(1))
    expect(all).toEqual(shape)
  })

  it('keeps cloth that rises towards its edge', () => {
    const rising = body.map((x, i) => (i % 3 === 2 && on[(i / 3) | 0] ? (beside((i / 3) | 0).some((n) => !on[n]) ? 0.014 : HIGH) : x))
    const out = sheetOf(shell, body, rising, on)
    const rim = Array.from(on, (yes, v) => (yes && beside(v).some((n) => !on[n]) ? height(out, v) : 1))
    expect(Math.min(...rim)).toBeGreaterThan(HIGH)
  })
})
