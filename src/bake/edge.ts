/**
 * The edge of a garment as a distance. The mesh of the clothes is much coarser than the picture on it, and where it is cut
 * along a soft mask the line wavers with every triangle. A distance grows evenly to both sides, so the cut is as smooth as
 * the edge itself.
 */

/** Cells to both sides of an edge over which the distance is known. At least as long as an edge of the mesh. */
export const RAMP = 9
const ROUNDS = 2
/**
 * Where between 0 and 1 a photo garment is cut out of its picture. Above a half, because its material leaves out what is below a
 * half, and that must never nibble at the rim.
 */
export const CUT = 0.58

/**
 * Turns a soft mask that ends at `level` into one that rises evenly by distance: `CUT` on the edge, and one more or less within
 * twice `RAMP` cells. The cut lies on the edge itself and not a little beside it, because cells have other sizes in every
 * triangle: beside an even edge a line at a distance of so many cells is wavy on the body.
 */
export function evenEdge(mask: Float32Array, open: (i: number) => boolean, W: number, H: number, level = 0.5): Float32Array {
  // the nearest point of the edge for every cell, as an offset
  const dx = new Float32Array(W * H).fill(1e3)
  const dy = new Float32Array(W * H).fill(1e3)
  const near = (i: number) => dx[i] ** 2 + dy[i] ** 2
  const offer = (i: number, x: number, y: number) => {
    if (x * x + y * y >= near(i)) return
    dx[i] = x
    dy[i] = y
  }
  let some = false
  for (let i = 0; i < W * H; i++) {
    if (!open(i)) continue
    const row = i - (i % W)
    for (const [j, x, y] of [[row + ((i + 1) % W), 1, 0], [i + W, 0, 1]]) {
      if (j >= W * H || !open(j)) continue
      const [a, b] = [mask[i] - level, mask[j] - level]
      if (a >= 0 === b >= 0) continue
      const t = a / (a - b)
      offer(i, x * t, y * t)
      offer(j, x * (t - 1), y * (t - 1))
      some = true
    }
  }
  if (!some) return mask
  const from = (i: number, c: number, y: number, x: number) => {
    if (y < 0 || y >= H) return
    const j = y * W + ((c + x + W) % W)
    if (dx[j] < 1e3) offer(i, dx[j] + x, dy[j] + y - ((i / W) | 0))
  }
  for (let round = 0; round < ROUNDS; round++) {
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) for (const [x, y] of [[-1, 0], [-1, -1], [0, -1], [1, -1]]) from(r * W + c, c, r + y, x)
      for (let c = W - 1; c >= 0; c--) from(r * W + c, c, r, 1)
    }
    for (let r = H - 1; r >= 0; r--) {
      for (let c = W - 1; c >= 0; c--) for (const [x, y] of [[1, 0], [1, 1], [0, 1], [-1, 1]]) from(r * W + c, c, r + y, x)
      for (let c = 0; c < W; c++) from(r * W + c, c, r, -1)
    }
  }
  return mask.map((m, i) => Math.min(1, Math.max(0, CUT + ((m >= level ? 1 : -1) * Math.sqrt(near(i))) / (2 * RAMP))))
}

/** How softly the edge is evened out, in metres on the body, and how many cells away others still count. */
const SPREAD = 0.0075
const REACH = 14
/** Cells to both sides of an edge that are looked at: it never moves further. */
const BAND = 7

/**
 * The share of cloth around every cell near an edge, 0 or 1 elsewhere. Rolled out, the cloth is stretched differently in every
 * triangle: a line that is even on the roll comes out wavy on the body. So distances are measured on the body, between the
 * places `x`, `y`, `z` of the cells in metres.
 */
export function evenOnBody(cover: ArrayLike<number>, open: (i: number) => boolean, [x, y, z]: ArrayLike<number>[], W: number, H: number): Float32Array {
  const out = Float32Array.from(cover, (v) => (v ? 1 : 0))
  const next = (i: number, dc: number, dr: number) => {
    const r = ((i / W) | 0) + dr
    if (r < 0 || r >= H) return -1
    const j = r * W + (((i % W) + dc + W) % W)
    return open(j) ? j : -1
  }
  const near = new Uint8Array(W * H)
  let front: number[] = []
  for (let i = 0; i < near.length; i++) {
    if (!open(i)) continue
    for (const [dc, dr] of [[1, 0], [0, 1]]) {
      const j = next(i, dc, dr)
      if (j < 0 || !cover[i] === !cover[j]) continue
      for (const k of [i, j]) {
        if (near[k]) continue
        near[k] = 1
        front.push(k)
      }
    }
  }
  if (!front.length) return out
  const band = [...front]
  for (let ring = 1; ring < BAND; ring++) {
    const further: number[] = []
    for (const i of front)
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const j = next(i, dc, dr)
        if (j < 0 || near[j]) continue
        near[j] = 1
        further.push(j)
      }
    band.push(...further)
    front = further
  }
  // a cell counts by its size on the body, or places where many cells lie close together would weigh more
  const sizes = new Float32Array(W * H).fill(-1)
  const sizeOf = (i: number): number => {
    if (sizes[i] >= 0) return sizes[i]
    const way = (dc: number, dr: number) => {
      const [a, b] = [next(i, -dc, -dr), next(i, dc, dr)]
      const [from, to] = [a < 0 ? i : a, b < 0 ? i : b]
      const steps = (a < 0 ? 0 : 1) + (b < 0 ? 0 : 1) || 1
      return [(x[to] - x[from]) / steps, (y[to] - y[from]) / steps, (z[to] - z[from]) / steps]
    }
    const [u, v] = [way(1, 0), way(0, 1)]
    return (sizes[i] = Math.max(1e-7, Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])))
  }
  for (const i of band) {
    let sum = 0
    let all = 0
    for (let dr = -REACH; dr <= REACH; dr++)
      for (let dc = -REACH; dc <= REACH; dc++) {
        const j = next(i, dc, dr)
        if (j < 0) continue
        const far = ((x[i] - x[j]) ** 2 + (y[i] - y[j]) ** 2 + (z[i] - z[j]) ** 2) / SPREAD ** 2
        if (far > 6.5) continue
        const weight = Math.exp(-far / 2) * sizeOf(j)
        all += weight
        if (cover[j]) sum += weight
      }
    out[i] = all > 0 ? sum / all : out[i]
  }
  return out
}

/** Cells beyond the end of a part of the body that go on like the last ones. */
const PAST = 3

/**
 * Lets values go on beyond the end of a part. A sleeve and the trunk have a roll of their own each, and pictures are read between
 * the cells: with nothing behind the last cell, cloth that runs on over the seam would have a row of holes there.
 */
export function pastTheEnd(values: Float32Array, open: (i: number) => boolean, W: number, H: number): Float32Array {
  const out = values.slice()
  const known = Uint8Array.from(values, (_, i) => (open(i) ? 1 : 0))
  for (let ring = 0; ring < PAST; ring++) {
    const found: [cell: number, value: number][] = []
    for (let i = 0; i < W * H; i++) {
      if (known[i]) continue
      const [r, c] = [(i / W) | 0, i % W]
      let [sum, n] = [0, 0]
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          if (r + dr < 0 || r + dr >= H) continue
          const j = (r + dr) * W + ((c + dc + W) % W)
          if (!known[j]) continue
          sum += out[j]
          n++
        }
      if (n) found.push([i, sum / n])
    }
    for (const [i, value] of found) {
      out[i] = value
      known[i] = 1
    }
  }
  return out
}
