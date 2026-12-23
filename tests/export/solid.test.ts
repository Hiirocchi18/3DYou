import { describe, expect, it } from 'vitest'
import { solid, writeStl, type Surface } from '@/export/solid'

/** A box of twelve triangles, or an open one without its lid. */
function box(x: number, y: number, z: number, size: number, lid = true): Surface {
  const positions = Float32Array.from({ length: 24 }, (_, i) => {
    const v = Math.floor(i / 3)
    return [x, y, z][i % 3] + ((v >> i % 3) & 1) * size
  })
  const quads = [[0, 2, 3, 1], [0, 1, 5, 4], [0, 4, 6, 2], [1, 3, 7, 5], [4, 5, 7, 6], ...(lid ? [[2, 6, 7, 3]] : [])]
  return { positions, indices: Uint32Array.from(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d])) }
}

/** Uses of each edge, counted with its direction. A closed body has every edge once each way. */
function openEdges({ indices }: Surface): number {
  const uses = new Map<string, number>()
  for (let t = 0; t < indices.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const [a, b] = [indices[t + k], indices[t + ((k + 1) % 3)]]
      uses.set(`${a} ${b}`, (uses.get(`${a} ${b}`) ?? 0) + 1)
    }
  let bad = 0
  for (const [edge, n] of uses) if (n !== 1 || uses.get(edge.split(' ').reverse().join(' ')) !== 1) bad++
  return bad
}

function volume({ positions: p, indices }: Surface): number {
  let sum = 0
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3]
    sum += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])
  }
  return sum / 6
}

describe('a solid for printing', () => {
  it('melts parts that run through each other into one closed body', () => {
    const out = solid([box(0, 0, 0, 0.1), box(0.05, 0.05, 0.05, 0.1)], { cell: 0.004 })
    expect(openEdges(out)).toBe(0)
    // a little larger than the union, because the surface lies almost one cell further out
    const union = 2 * 0.1 ** 3 - 0.05 ** 3
    expect(volume(out)).toBeGreaterThan(union)
    expect(volume(out)).toBeLessThan(union * 1.35)
  })

  it('keeps the wall of an open box and closes narrow gaps', () => {
    const open = solid([box(0, 0, 0, 0.1, false)], { cell: 0.004 })
    expect(openEdges(open)).toBe(0)
    expect(volume(open)).toBeLessThan(0.1 ** 3 * 0.75)
    // a second box leaves a gap of a centimetre at the top: it is a lid now
    const lid = box(0.005, 0.02, 0.005, 0.09)
    expect(volume(solid([box(0, 0, 0, 0.1, false), lid], { cell: 0.004 }))).toBeGreaterThan(0.1 ** 3 * 0.95)
  })

  it('is closed for a heap of loose triangles', () => {
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const positions = Float32Array.from({ length: 900 }, () => random() * 0.15)
    const out = solid([{ positions, indices: Uint32Array.from({ length: 300 }, (_, i) => i) }], { cell: 0.004 })
    expect(out.indices.length).toBeGreaterThan(1000)
    expect(openEdges(out)).toBe(0)
  })

  it('writes millimetres with Z up', async () => {
    const view = new DataView(await writeStl(box(-0.05, 0, 0, 0.1), 50).arrayBuffer())
    expect(view.getUint32(80, true)).toBe(12)
    expect(view.byteLength).toBe(84 + 12 * 50)
    let [low, high] = [Infinity, -Infinity]
    for (let t = 0; t < 12; t++) for (let k = 0; k < 3; k++) {
      const z = view.getFloat32(84 + t * 50 + 12 + k * 12 + 8, true)
      ;[low, high] = [Math.min(low, z), Math.max(high, z)]
    }
    expect([low, high]).toEqual([0, 50])
  })

  it('stops when asked and refuses nothing at all', () => {
    expect(() => solid([box(0, 0, 0, 0.1)], { check: () => { throw new DOMException('Cancelled', 'AbortError') } })).toThrow('Cancelled')
    expect(() => solid([])).toThrow('nothing to print')
  })
})
