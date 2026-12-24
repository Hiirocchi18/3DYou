/**
 * The edge of a garment as a distance. The mesh of the clothes is much coarser than the picture on it, and where it is cut
 * along a soft mask the line wavers with every triangle. A distance grows evenly to both sides, so the cut is as smooth as
 * the edge itself.
 */

/** Cells to both sides of an edge over which the distance is known. At least as long as an edge of the mesh. */
export const RAMP = 9
const ROUNDS = 2

/** Turns a soft mask that ends at a half into one that rises evenly by distance: 0.5 on the edge, 0 and 1 `RAMP` cells away. */
export function evenEdge(mask: Float32Array, open: (i: number) => boolean, W: number, H: number): Float32Array {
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
      const [a, b] = [mask[i] - 0.5, mask[j] - 0.5]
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
  return mask.map((m, i) => Math.min(1, Math.max(0, 0.5 + ((m >= 0.5 ? 1 : -1) * Math.sqrt(near(i))) / (2 * RAMP))))
}
