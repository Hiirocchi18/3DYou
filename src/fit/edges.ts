import { cross, len, type Vec3 } from '@/core/vec'

/** Neighbours of every vertex along the edges of a quad mesh, and the area each vertex stands for. */
export interface Edges {
  start: Uint32Array
  list: Uint32Array
  /** Square metres. */
  area: Float32Array
}

export function edgesOf(quads: ArrayLike<number>, points: ArrayLike<number>, count = points.length / 3): Edges {
  const near: Set<number>[] = Array.from({ length: count }, () => new Set())
  const area = new Float32Array(count)
  const side = (a: number, b: number): Vec3 => [points[b * 3] - points[a * 3], points[b * 3 + 1] - points[a * 3 + 1], points[b * 3 + 2] - points[a * 3 + 2]]
  for (let q = 0; q < quads.length; q += 4) {
    const [a, b, c, d] = [quads[q], quads[q + 1], quads[q + 2], quads[q + 3]]
    for (const [i, j] of [[a, b], [b, c], [c, d], [d, a]]) {
      if (i === j) continue
      near[i].add(j)
      near[j].add(i)
    }
    const size = len(cross(side(a, c), side(b, d))) / 2
    for (const v of [a, b, c, d]) area[v] += size / 4
  }
  const start = new Uint32Array(count + 1)
  for (let i = 0; i < count; i++) start[i + 1] = start[i] + near[i].size
  const list = new Uint32Array(start[count])
  near.forEach((set, i) => list.set([...set], start[i]))
  // slivers would otherwise count as infinitely stiff
  const positive = Array.from(area).filter((a) => a > 0).sort((a, b) => a - b)
  const least = positive.length ? positive[Math.floor(positive.length * 0.05)] : 1
  for (let i = 0; i < count; i++) area[i] = Math.max(area[i], least)
  return { start, list, area }
}
