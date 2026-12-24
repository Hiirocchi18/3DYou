import { describe, expect, it } from 'vitest'
import { finer, samePoints, type Mesh } from '@/bake/finer'

/** A sheet of n x n squares, each cut into two triangles. */
function sheet(n: number): Mesh {
  const uvs: number[] = []
  const indices: number[] = []
  for (let r = 0; r <= n; r++) for (let c = 0; c <= n; c++) uvs.push(c / n, r / n)
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const a = r * (n + 1) + c
      indices.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1)
    }
  const count = uvs.length / 2
  return { uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices), bones: Uint16Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : (i / 4) % 2)), weights: Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : 1)) }
}

const area = ({ uvs, indices }: Pick<Mesh, 'uvs' | 'indices'>) => {
  let sum = 0
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 2, indices[i + 1] * 2, indices[i + 2] * 2]
    const own = ((uvs[b] - uvs[a]) * (uvs[c + 1] - uvs[a + 1]) - (uvs[c] - uvs[a]) * (uvs[b + 1] - uvs[a + 1])) / 2
    expect(own).toBeGreaterThan(0)
    sum += own
  }
  return sum
}

describe('finer', () => {
  const mesh = sheet(6)
  const same = Uint32Array.from({ length: mesh.uvs.length / 2 }, (_, i) => i)
  /** A strap narrower than a triangle. */
  const strap = (u: number) => 0.5 + (0.05 - Math.abs(u - 0.58)) * 4

  it('halves only what the edge crosses, without gaps or overlaps', () => {
    const out = finer(mesh, same, strap, 0.5, [0.04, 0.04])
    expect(area(out)).toBeCloseTo(1, 5)
    const edges = new Map<string, number>()
    for (let i = 0; i < out.indices.length; i += 3) for (let k = 0; k < 3; k++) {
      const [a, b] = [out.indices[i + k], out.indices[i + ((k + 1) % 3)]]
      const name = a < b ? `${a} ${b}` : `${b} ${a}`
      edges.set(name, (edges.get(name) ?? 0) + 1)
    }
    const rim = (v: number) => out.uvs[v * 2] % 1 === 0 || out.uvs[v * 2 + 1] % 1 === 0
    for (const [name, n] of edges) if (n === 1) expect(name.split(' ').map(Number).every(rim)).toBe(true)
    // far from the strap nothing changes
    expect(out.indices.length).toBeLessThan(mesh.indices.length * 12)
  })

  it('finds a strap that no corner touches', () => {
    const out = finer(mesh, same, strap, 0.5, [0.04, 0.04])
    let inside = 0
    for (let v = 0; v < out.uvs.length / 2; v++) if (strap(out.uvs[v * 2]) > 0.5) inside++
    expect(inside).toBeGreaterThan(20)
  })

  it('puts new points in the middle and shares their bones', () => {
    const out = finer(mesh, same, strap, 0.5, [0.04, 0.04])
    const first = mesh.uvs.length / 2
    expect(out.halves.length / 2).toBe(out.uvs.length / 2 - first)
    for (let n = 0; n < out.halves.length / 2; n++) {
      const [a, b] = [out.halves[n * 2], out.halves[n * 2 + 1]]
      expect(Math.max(a, b)).toBeLessThan(first + n)
      expect(out.uvs[(first + n) * 2]).toBeCloseTo((out.uvs[a * 2] + out.uvs[b * 2]) / 2, 6)
      expect(out.weights.subarray((first + n) * 4, (first + n) * 4 + 4).reduce((s, w) => s + w, 0)).toBeCloseTo(1, 5)
    }
  })

  it('leaves a garment without an edge alone', () => {
    const out = finer(mesh, same, () => 1, 0.5, [0.04, 0.04])
    expect(out.indices).toEqual(mesh.indices)
    expect(out.halves.length).toBe(0)
  })

  it('halves both sides of a seam', () => {
    // two triangles with one common side whose corners exist twice
    const two: Mesh = { uvs: Float32Array.from([0, 0, 1, 0, 0, 1, 0.1, 0.9, 0.9, 0.1, 1, 1]), indices: Uint32Array.from([0, 1, 2, 3, 4, 5]), bones: new Uint16Array(24), weights: Float32Array.from({ length: 24 }, (_, i) => (i % 4 ? 0 : 1)) }
    const points = samePoints(6, [{ data: [0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1], size: 2 }])
    const out = finer(two, points, (u, v) => (u + v < 0.6 ? 1 : 0), 0.5, [0.6, 0.6])
    expect(area(out)).toBeGreaterThan(0)
    // the second triangle is not at the edge, but its side was halved with that of the first
    expect(out.indices.length / 3).toBeGreaterThan(5)
  })
})
