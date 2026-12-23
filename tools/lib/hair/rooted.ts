/** Gives guides that were drawn for another head their place in this scalp. */
import { closestOnTriangle } from '@/core/mesh'
import type { Vec3 } from '@/core/vec'
import type { Bed } from '@/hair/grow'
import { POINTS } from '@/hair/strands'

/** Moves the first point of every guide onto the skin and keeps the rest outside. Guides rooted beyond the hairline are left out. */
export function rooted(guides: Float32Array, { scalp, rest, field }: Bed): { guides: Float32Array; roots: Uint16Array<ArrayBuffer> } {
  const { triangles, places, ears } = scalp
  const mask = scalp.hairMask({ soft: 0.02 })
  const row = POINTS * 3
  const roots: number[] = []
  const kept: number[] = []
  const bary = [0, 0, 0]
  const at = (v: number, c: number) => rest[v * 3 + c]
  for (let g = 0; g < guides.length; g += row) {
    const [x, y, z] = [guides[g], guides[g + 1], guides[g + 2]]
    let best = Infinity
    let found = -1
    const w = [0, 0, 0]
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]]
      if (ears[a] || ears[b] || ears[c] || Math.abs(at(a, 0) - x) > 0.05 || Math.abs(at(a, 1) - y) > 0.05 || Math.abs(at(a, 2) - z) > 0.05) continue
      const d = closestOnTriangle(x, y, z, at(a, 0), at(a, 1), at(a, 2), at(b, 0), at(b, 1), at(b, 2), at(c, 0), at(c, 1), at(c, 2), bary)
      if (d >= best) continue
      best = d
      found = t
      for (let k = 0; k < 3; k++) w[k] = bary[k]
    }
    if (found < 0) continue
    const place: Vec3 = [0, 0, 0]
    const spot: Vec3 = [0, 0, 0]
    for (let k = 0; k < 3; k++)
      for (let c = 0; c < 3; c++) {
        place[c] += places[triangles[found + k] * 3 + c] * w[k]
        spot[c] += at(triangles[found + k], c) * w[k]
      }
    const l = Math.hypot(...place)
    if (mask([place[0] / l, place[1] / l, place[2] / l], spot) < 0.3) continue
    for (let c = 0; c < 3; c++) guides[g + c] = spot[c]
    for (let i = 1; i < POINTS; i++) field.push(guides, g + i * 3, Math.min(0.002, 0.0003 + i * 0.0004))
    kept.push(g)
    for (let k = 0; k < 3; k++) roots.push(triangles[found + k])
  }
  const out = new Float32Array(kept.length * row)
  kept.forEach((g, k) => out.set(guides.subarray(g, g + row), k * row))
  return { guides: out, roots: Uint16Array.from(roots) }
}
