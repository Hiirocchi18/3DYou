import { describe, expect, it } from 'vitest'
import { withoutLedges } from '@/bake/ledge'
import { LEG_L, TRUNK } from '@/fit/shell'

/** A tube of trousers, 3 mm per row: the first rows belong to the trunk, where a bag pushed them out. */
describe('trousers around the hips', () => {
  const [C, R, SEAM] = [40, 80, 30]
  const tube = (wide: (r: number) => number) => Float32Array.from({ length: C * (R + 1) * 3 }, (_, i) => {
    const [v, k] = [Math.floor(i / 3), i % 3]
    const [r, a] = [Math.floor(v / C), (2 * Math.PI * (v % C)) / C]
    return [Math.cos(a) * wide(r), 0.9 - r * 0.003, Math.sin(a) * wide(r)][k]
  })
  const [quads, triangles, corners, partOf]: number[][] = [[], [], [], []]
  for (let r = 0; r < R; r++)
    for (let c = 0; c < C; c++) {
      const [a, b] = [r * C + c, r * C + ((c + 1) % C)]
      const y = r < SEAM ? r : r - SEAM
      quads.push(a, b, b + C, a + C)
      triangles.push(a, b, a + C, b, b + C, a + C)
      corners.push(c, y, c + 1, y, c, y + 1, c + 1, y, c + 1, y + 1, c, y + 1)
      partOf.push(...(r < SEAM ? [TRUNK, TRUNK] : [LEG_L, LEG_L]))
    }
  const looks = Array.from({ length: 7 }, (_, part) => ({ roll: { part, columns: C, near: new Int32Array(C * R).fill(-1), rows: part === TRUNK ? SEAM : part === LEG_L ? R - SEAM : 0 } }))
  const body = tube(() => 0.09)
  const input = { shell: { count: C * (R + 1), quads: Uint32Array.from(quads), triangles: Uint32Array.from(triangles), partOf: Uint8Array.from(partOf) }, unrolled: { corners: Float32Array.from(corners) }, looks, body } as never
  const wide = (points: Float32Array, r: number) => Math.hypot(points[r * C * 3], points[r * C * 3 + 2])

  it('have no step where the legs begin', () => {
    const out = withoutLedges(input, tube((r) => (r <= SEAM ? 0.115 : 0.095)), () => true)
    for (let r = 5; r < R; r++) expect(Math.abs(wide(out, r + 1) - wide(out, r))).toBeLessThan(0.006)
    // the waist stays
    expect(wide(out, 2)).toBeCloseTo(0.115, 2)
  })

  it('keep gentle shapes, and other clothes keep everything', () => {
    const gentle = tube((r) => 0.1 + 0.005 * Math.sin(r / 12))
    withoutLedges(input, gentle, () => true).forEach((x, i) => expect(x).toBeCloseTo(gentle[i], 3))
    const step = tube((r) => (r <= SEAM ? 0.115 : 0.095))
    expect(withoutLedges(input, step, () => false)).toBe(step)
  })
})
