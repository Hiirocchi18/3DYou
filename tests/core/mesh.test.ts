import { describe, expect, it } from 'vitest'
import { applyStencil, buildAdjacency, closestOnTriangle, skinPositions, smoothValues, splitWedges, subdivideQuads, triangulate, vertexNormals } from '@/core/mesh'
import { projectPoints, rasterTriangles, rasterUv, renderDepth } from '@/core/raster'

const CUBE = Float32Array.of(-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1)
const CUBE_QUADS = [4, 5, 6, 7, 1, 0, 3, 2, 5, 1, 2, 6, 0, 4, 7, 3, 7, 6, 2, 3, 0, 1, 5, 4]

describe('mesh basics', () => {
  it('computes outward normals', () => {
    const n = vertexNormals(CUBE, triangulate(CUBE_QUADS))
    for (let v = 0; v < 8; v++) expect(n[v * 3] * CUBE[v * 3] + n[v * 3 + 1] * CUBE[v * 3 + 1] + n[v * 3 + 2] * CUBE[v * 3 + 2]).toBeGreaterThan(1)
  })
  it('finds three neighbours per cube corner', () => {
    const adj = buildAdjacency(CUBE_QUADS, 8, 4)
    for (let v = 0; v < 8; v++) expect(adj.start[v + 1] - adj.start[v]).toBe(3)
  })
  it('smooths unmasked values only', () => {
    const adj = buildAdjacency(CUBE_QUADS, 8, 4)
    const values = Float32Array.of(1, 0, 0, 0, 0, 0, 0, 0)
    smoothValues(values, 1, adj, 1, 1, [0, 1, 1, 1, 1, 1, 1, 1])
    expect(values[0]).toBe(1)
    expect(values[1]).toBeCloseTo(1 / 3, 6)
  })
})

describe('subdivideQuads', () => {
  it('follows Catmull-Clark on a cube', () => {
    const s = subdivideQuads(CUBE_QUADS, 8)
    const p = applyStencil(s.stencil, CUBE, 3)
    expect(p.length / 3).toBe(8 + 12 + 6)
    expect(s.quads.length / 4).toBe(24)
    // A cube corner moves to 5/9 of its position: (F + 2R + 0P) / 3 with F = 1/3 and R = 2/3.
    expect(Math.abs(p[0])).toBeCloseTo(5 / 9, 5)
    for (let r = 0; r < s.stencil.start.length - 1; r++) {
      let sum = 0
      for (let k = s.stencil.start[r]; k < s.stencil.start[r + 1]; k++) sum += s.stencil.weight[k]
      expect(sum).toBeCloseTo(1, 6)
    }
  })
  it('keeps open borders in place and linear mode exact', () => {
    const quad = Float32Array.of(0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0)
    const linear = subdivideQuads([0, 1, 2, 3], 4, 'linear')
    const p = applyStencil(linear.stencil, quad, 3)
    expect(Array.from(p.slice(0, 12))).toEqual(Array.from(quad))
    expect(Array.from(p.slice(-3))).toEqual([1, 1, 0])
    expect(Array.from(linear.quads.slice(4, 8))[0]).toBe(1)
  })
})

it('splitWedges separates seam vertices', () => {
  const w = splitWedges([0, 1, 2, 3, 1, 4, 5, 2], [0, 1, 2, 3, 6, 4, 5, 7], 8)
  expect(w.positionOf.length).toBe(8)
  expect(w.faces[1]).not.toBe(w.faces[4])
  expect(w.positionOf[w.faces[1]]).toBe(w.positionOf[w.faces[4]])
})

it('skins with column-major matrices', () => {
  const move = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1]
  const still = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const out = skinPositions(Float32Array.of(1, 2, 3), [0, 1, 0, 0], [0.5, 0.5, 0, 0], [...move, ...still])
  expect(Array.from(out)).toEqual([3.5, 2, 3])
})

it('closestOnTriangle covers face, edge and corner', () => {
  const b = [0, 0, 0]
  const at = (x: number, y: number, z: number) => closestOnTriangle(x, y, z, 0, 0, 0, 1, 0, 0, 0, 1, 0, b)
  expect(at(0.25, 0.25, 2)).toBeCloseTo(4, 9)
  expect(b[1]).toBeCloseTo(0.25, 9)
  expect(at(0.5, -1, 0)).toBeCloseTo(1, 9)
  expect(at(3, 0, 0)).toBeCloseTo(4, 9)
  expect(b[1]).toBe(1)
})

describe('raster', () => {
  it('covers a square made of two triangles exactly once in area', () => {
    const seen = new Float32Array(100)
    rasterTriangles([1, 1, 9, 1, 9, 9, 1, 9], 2, [0, 1, 2, 0, 2, 3], 10, 10, (p) => (seen[p] = 1))
    expect(seen.reduce((a, b) => a + b, 0)).toBe(64)
  })
  it('interpolates barycentrics that reproduce the pixel centre, for both windings', () => {
    const v = [1.2, 0.7, 8.9, 2.1, 3.3, 9.4]
    for (const tri of [[0, 1, 2], [0, 2, 1]]) {
      let hits = 0
      rasterTriangles(v, 2, tri, 10, 10, (p, _t, b0, b1, b2) => {
        hits++
        const b = [b0, b1, b2]
        const x = tri.reduce((s, i, k) => s + b[k] * v[i * 2], 0)
        const y = tri.reduce((s, i, k) => s + b[k] * v[i * 2 + 1], 0)
        expect(x).toBeCloseTo((p % 10) + 0.5, 5)
        expect(y).toBeCloseTo(Math.floor(p / 10) + 0.5, 5)
      })
      expect(hits).toBeGreaterThan(20)
    }
  })
  it('projects with +Y up and keeps the nearest triangle', () => {
    const camera = { width: 20, height: 20, focal: 20, cx: 10, cy: 10 }
    const far = [-1, -1, -4, 1, -1, -4, 0, 1, -4]
    const near = [-0.2, -0.2, -2, 0.2, -0.2, -2, 0, 0.2, -2]
    const p = projectPoints(camera, Float32Array.from([...far, ...near]))
    expect(p[7]).toBeLessThan(10)
    const depth = renderDepth(p, [0, 1, 2, 3, 4, 5], 20, 20)
    expect(depth.triangle[10 * 20 + 10]).toBe(1)
    expect(depth.inverse.data[10 * 20 + 10]).toBeCloseTo(0.5, 5)
    expect(depth.triangle[14 * 20 + 6]).toBe(0)
  })
  it('puts v = 0 at the bottom of a texture', () => {
    const map = rasterUv([0, 0, 1, 0, 0, 0.5], [0, 1, 2], 16)
    expect(map.triangle[15 * 16]).toBe(0)
    expect(map.triangle[0]).toBe(-1)
  })
})
