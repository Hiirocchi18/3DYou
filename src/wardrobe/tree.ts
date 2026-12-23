/**
 * Closest-point search on a triangle surface. Fitting asks for the distance to the body a few hundred thousand
 * times per outfit, on surfaces that share one triangle list and differ in shape. The order of the tree is
 * therefore found once per list, and a new shape only refreshes the bounds.
 */

/** The result of a search is left in the fields of the tree. */
export interface ContactTree {
  triangles: Uint32Array
  positions: Float32Array
  /** False when nothing lies within the limit. */
  closest(x: number, y: number, z: number, limit: number): boolean
  /** From the surface to the query point. */
  dx: number
  dy: number
  dz: number
  /** Unit normal at the hit. */
  nx: number
  ny: number
  nz: number
  face: number
  u: number
  v: number
}

const LEAF = 4

/** Nodes in depth-first order: the first child follows its parent, `next` holds the second child. */
interface Order {
  /** Triangles (as offsets into the list) in tree order. */
  order: Uint32Array
  /** Second child, or 0 for a leaf. */
  next: Uint32Array
  start: Uint32Array
  end: Uint32Array
  count: number
}

const orders = new WeakMap<Uint32Array, Order>()

function orderOf(t: Uint32Array, p: Float32Array): Order {
  const known = orders.get(t)
  if (known) return known
  const n = t.length / 3
  const order = Uint32Array.from({ length: n }, (_, i) => i * 3)
  const middle = new Float32Array(n * 3)
  for (let f = 0; f < n; f++) for (let c = 0; c < 3; c++) middle[f * 3 + c] = p[t[f * 3] * 3 + c] + p[t[f * 3 + 1] * 3 + c] + p[t[f * 3 + 2] * 3 + c]
  const most = Math.max(2, n * 2)
  const tree: Order = { order, next: new Uint32Array(most), start: new Uint32Array(most), end: new Uint32Array(most), count: 0 }
  const split = (start: number, end: number, depth: number): number => {
    const node = tree.count++
    tree.start[node] = start
    tree.end[node] = end
    if (end - start <= LEAF) return node
    let axis = 0
    let widest = -1
    let pivot = 0
    for (let c = 0; c < 3; c++) {
      let [lo, hi] = [Infinity, -Infinity]
      for (let i = start; i < end; i++) {
        const x = middle[order[i] + c]
        if (x < lo) lo = x
        if (x > hi) hi = x
      }
      if (hi - lo > widest) {
        widest = hi - lo
        axis = c
        pivot = (lo + hi) / 2
      }
    }
    let at = start
    for (let i = start; i < end; i++) {
      const k = order[i]
      if (middle[k + axis] >= pivot) continue
      order[i] = order[at]
      order[at++] = k
    }
    if (at === start || at === end || depth > 40) at = (start + end) >>> 1
    split(start, at, depth + 1)
    tree.next[node] = split(at, end, depth + 1)
    return node
  }
  if (n) split(0, n, 0)
  orders.set(t, tree)
  return tree
}

export function contactTree(p: Float32Array, t: Uint32Array): ContactTree {
  const { order, next, start, end, count } = orderOf(t, p)
  const bounds = new Float32Array(count * 6)
  for (let node = count - 1; node >= 0; node--) {
    const o = node * 6
    if (next[node]) {
      const [a, b] = [(node + 1) * 6, next[node] * 6]
      for (let c = 0; c < 3; c++) {
        bounds[o + c] = Math.min(bounds[a + c], bounds[b + c])
        bounds[o + 3 + c] = Math.max(bounds[a + 3 + c], bounds[b + 3 + c])
      }
      continue
    }
    for (let c = 0; c < 3; c++) {
      let [lo, hi] = [Infinity, -Infinity]
      for (let i = start[node]; i < end[node]; i++)
        for (let k = 0; k < 3; k++) {
          const x = p[t[order[i] + k] * 3 + c]
          if (x < lo) lo = x
          if (x > hi) hi = x
        }
      bounds[o + c] = lo
      bounds[o + 3 + c] = hi
    }
  }
  const stack = new Uint32Array(96)
  const waiting = new Float64Array(96)
  const distance = (node: number, x: number, y: number, z: number): number => {
    const o = node * 6
    const u = x < bounds[o] ? bounds[o] - x : x > bounds[o + 3] ? x - bounds[o + 3] : 0
    const v = y < bounds[o + 1] ? bounds[o + 1] - y : y > bounds[o + 4] ? y - bounds[o + 4] : 0
    const w = z < bounds[o + 2] ? bounds[o + 2] - z : z > bounds[o + 5] ? z - bounds[o + 5] : 0
    return u * u + v * v + w * w
  }
  const tree: ContactTree = {
    triangles: t, positions: p, dx: 0, dy: 0, dz: 0, nx: 0, ny: 0, nz: 0, face: -1, u: 0, v: 0,
    closest(x, y, z, limit) {
      let best = limit * limit
      let face = -1
      let [hu, hv] = [0, 0]
      let top = 0
      if (count) {
        stack[0] = 0
        waiting[top++] = distance(0, x, y, z)
      }
      while (top) {
        let node = stack[--top]
        if (waiting[top] >= best) continue
        // down the nearer side, the other one waits
        let reach = true
        while (next[node]) {
          const [a, b] = [node + 1, next[node]]
          const da = distance(a, x, y, z)
          const db = distance(b, x, y, z)
          const [near, far, dn, df] = da <= db ? [a, b, da, db] : [b, a, db, da]
          if (dn >= best) {
            reach = false
            break
          }
          if (df < best) {
            stack[top] = far
            waiting[top++] = df
          }
          node = near
        }
        if (!reach) continue
        for (let i = start[node]; i < end[node]; i++) {
          const f = order[i]
          const a = t[f] * 3, b = t[f + 1] * 3, c = t[f + 2] * 3
          const bx = p[b] - p[a], by = p[b + 1] - p[a + 1], bz = p[b + 2] - p[a + 2]
          const cx = p[c] - p[a], cy = p[c + 1] - p[a + 1], cz = p[c + 2] - p[a + 2]
          const rx = x - p[a], ry = y - p[a + 1], rz = z - p[a + 2]
          const d1 = bx * rx + by * ry + bz * rz, d2 = cx * rx + cy * ry + cz * rz
          const bb = bx * bx + by * by + bz * bz, bc = bx * cx + by * cy + bz * cz, cc = cx * cx + cy * cy + cz * cz
          const d3 = d1 - bb, d4 = d2 - bc, d5 = d1 - bc, d6 = d2 - cc
          const A = d3 * d6 - d5 * d4, B = d5 * d2 - d1 * d6, C = d1 * d4 - d3 * d2
          let u = 0
          let v = 0
          if (d1 <= 0 && d2 <= 0) u = v = 0
          else if (d3 >= 0 && d4 <= d3) u = 1
          else if (d6 >= 0 && d5 <= d6) v = 1
          else if (C <= 0 && d1 >= 0 && d3 <= 0) u = d1 / (bb || 1)
          else if (B <= 0 && d2 >= 0 && d6 <= 0) v = d2 / (cc || 1)
          else if (A <= 0 && d4 >= d3 && d5 >= d6) {
            v = (d4 - d3) / (d4 - d3 + (d5 - d6) || 1)
            u = 1 - v
          } else {
            const inv = 1 / (A + B + C || 1)
            u = B * inv
            v = C * inv
          }
          const dx = rx - bx * u - cx * v, dy = ry - by * u - cy * v, dz = rz - bz * u - cz * v
          const d = dx * dx + dy * dy + dz * dz
          if (d >= best || bb * cc - bc * bc < 1e-26) continue
          best = d
          face = f
          hu = u
          hv = v
        }
      }
      tree.face = face
      if (face < 0) return false
      const a = t[face] * 3, b = t[face + 1] * 3, c = t[face + 2] * 3
      const bx = p[b] - p[a], by = p[b + 1] - p[a + 1], bz = p[b + 2] - p[a + 2]
      const cx = p[c] - p[a], cy = p[c + 1] - p[a + 1], cz = p[c + 2] - p[a + 2]
      const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz)
      tree.u = hu
      tree.v = hv
      tree.nx = nx / l
      tree.ny = ny / l
      tree.nz = nz / l
      tree.dx = x - p[a] - bx * hu - cx * hv
      tree.dy = y - p[a + 1] - by * hu - cy * hv
      tree.dz = z - p[a + 2] - bz * hu - cz * hv
      return true
    },
  }
  return tree
}
