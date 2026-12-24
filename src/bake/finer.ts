/**
 * The mesh of a photo garment is coarser than the picture that cuts it out. Where the edge crosses a wide triangle the cut
 * runs straight through it, and a strap or a hem gets bites. Triangles at the edge are therefore halved until the cut can
 * follow the picture.
 */

/** Everything of a garment that changes when its triangles are halved. */
export interface Mesh {
  uvs: Float32Array
  indices: Uint32Array
  bones: Uint16Array
  weights: Float32Array
}

export interface Finer extends Mesh {
  /** The two vertices in the middle of which each new one lies, in order. A parent may be a new vertex itself. */
  halves: Uint32Array
}

/** Most rounds of halving. */
const ROUNDS = 3
/** Places between the corners at which the picture is looked at. */
const INSIDE = [[0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [1 / 3, 1 / 3, 1 / 3], [0.75, 0.25, 0], [0.25, 0.75, 0], [0, 0.75, 0.25], [0, 0.25, 0.75], [0.25, 0, 0.75], [0.75, 0, 0.25], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]]

/** Four strongest bones of the middle between two vertices. */
function between(bones: number[], weights: number[], a: number, b: number): void {
  const sum = new Map<number, number>()
  for (const v of [a, b]) for (let k = 0; k < 4; k++) if (weights[v * 4 + k] > 0) sum.set(bones[v * 4 + k], (sum.get(bones[v * 4 + k]) ?? 0) + weights[v * 4 + k])
  const top = [...sum].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, 4)
  const total = top.reduce((s, [, w]) => s + w, 0) || 1
  for (let k = 0; k < 4; k++) {
    bones.push(top[k]?.[0] ?? 0)
    weights.push((top[k]?.[1] ?? 0) / total)
  }
}

/**
 * Halves the triangles through which the edge of the picture runs. `cover` tells how much of a place (u, v) is cloth, the
 * cloth ends at `edge`, `least` is the length in texture coordinates (u, v) that is fine enough. `same` gives vertices that lie
 * on one point, on both sides of a seam of the layout, the same number, so that no gap opens there.
 */
export function finer(mesh: Mesh, same: ArrayLike<number>, cover: (u: number, v: number) => number, edge: number, least: [number, number]): Finer {
  const uvs = Array.from(mesh.uvs)
  const bones = Array.from(mesh.bones)
  const weights = Array.from(mesh.weights)
  const point = Array.from(same)
  const halves: number[] = []
  let points = point.reduce((most, p) => Math.max(most, p), 0) + 1
  let indices = Array.from(mesh.indices)
  // the middle of an edge between two points is one point, whichever triangle asks
  const joined = new Map<string, number>()
  const values: number[] = []
  const valueOf = (v: number) => (values[v] ??= cover(uvs[v * 2], uvs[v * 2 + 1]))
  const key = (a: number, b: number) => (point[a] < point[b] ? `${point[a]} ${point[b]}` : `${point[b]} ${point[a]}`)
  const long = (a: number, b: number) => Math.hypot((uvs[a * 2] - uvs[b * 2]) / least[0], (uvs[a * 2 + 1] - uvs[b * 2 + 1]) / least[1])
  for (let round = 0; round < ROUNDS; round++) {
    const marked = new Set<string>()
    for (let i = 0; i < indices.length; i += 3) {
      const t = [indices[i], indices[i + 1], indices[i + 2]]
      const sides = [long(t[0], t[1]), long(t[1], t[2]), long(t[2], t[0])]
      if (Math.max(...sides) <= 1) continue
      const at = t.map(valueOf)
      let [low, high] = [Math.min(...at), Math.max(...at)]
      // a narrow strap may run between all three corners
      for (const w of INSIDE) {
        if (low < edge && high >= edge) break
        const value = cover(w[0] * uvs[t[0] * 2] + w[1] * uvs[t[1] * 2] + w[2] * uvs[t[2] * 2], w[0] * uvs[t[0] * 2 + 1] + w[1] * uvs[t[1] * 2 + 1] + w[2] * uvs[t[2] * 2 + 1])
        low = Math.min(low, value)
        high = Math.max(high, value)
      }
      if (low >= edge || high < edge) continue
      for (let k = 0; k < 3; k++) if (sides[k] > 1) marked.add(key(t[k], t[(k + 1) % 3]))
    }
    if (!marked.size) break
    const made = new Map<number, number>()
    const half = (a: number, b: number): number => {
      const name = key(a, b)
      if (!marked.has(name)) return -1
      const pair = Math.min(a, b) * 0x4000000 + Math.max(a, b)
      const known = made.get(pair)
      if (known !== undefined) return known
      const v = uvs.length / 2
      made.set(pair, v)
      uvs.push((uvs[a * 2] + uvs[b * 2]) / 2, (uvs[a * 2 + 1] + uvs[b * 2 + 1]) / 2)
      between(bones, weights, a, b)
      halves.push(a, b)
      let p = joined.get(name)
      if (p === undefined) joined.set(name, (p = points++))
      point.push(p)
      return v
    }
    const next: number[] = []
    for (let i = 0; i < indices.length; i += 3) {
      const t = [indices[i], indices[i + 1], indices[i + 2]]
      const m = [half(t[0], t[1]), half(t[1], t[2]), half(t[2], t[0])]
      const count = m.filter((v) => v >= 0).length
      if (!count) next.push(...t)
      else if (count === 3) next.push(t[0], m[0], m[2], m[0], t[1], m[1], m[2], m[1], t[2], m[0], m[1], m[2])
      else if (count === 1) {
        const k = m.findIndex((v) => v >= 0)
        const [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]]
        next.push(a, m[k], c, m[k], b, c)
      } else {
        // the corner between the two halved sides, and the shorter way across what is left
        const k = m.findIndex((v) => v < 0)
        const [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]]
        const [p, q] = [m[(k + 1) % 3], m[(k + 2) % 3]]
        next.push(p, c, q)
        if (long(a, p) < long(b, q)) next.push(a, b, p, a, p, q)
        else next.push(a, b, q, b, p, q)
      }
    }
    indices = next
  }
  return { uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices), bones: Uint16Array.from(bones), weights: Float32Array.from(weights), halves: Uint32Array.from(halves) }
}

/** Numbers that are equal for vertices whose rows of `parts` are equal. */
export function samePoints(count: number, parts: { data: ArrayLike<number>; size: number }[]): Uint32Array {
  const known = new Map<string, number>()
  return Uint32Array.from({ length: count }, (_, v) => {
    let name = ''
    for (const { data, size } of parts) for (let k = 0; k < size; k++) name += `${data[v * size + k]},`
    let id = known.get(name)
    if (id === undefined) known.set(name, (id = known.size))
    return id
  })
}
