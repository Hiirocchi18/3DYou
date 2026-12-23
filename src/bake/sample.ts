/** Reads the photo through the pointers of the rolled out clothes. */
import type { Look } from './look'
import type { Fill } from './quilt'

export interface Sample {
  x: number
  y: number
  lit: [number, number, number]
  around: number
  along: number
}

/** Place in the photo, light and slopes for one source of a cell; `fx`, `fy` are the place within the cell. */
export function pick(look: Look, fill: Fill, i: number, second: 0 | 1, fx: number, fy: number, out: Sample): boolean {
  const { columns: W, rows: H } = look.roll
  const mirrored = (second ? fill.flips[i] >> 1 : fill.flips[i]) & 1
  const c = (second ? fill.c2[i] : fill.c1[i]) + (mirrored ? -fx : fx)
  const r = (second ? fill.r2[i] : fill.r1[i]) + fy
  const c0 = Math.floor(c)
  const r0 = Math.floor(r)
  const tx = c - c0
  const ty = r - r0
  out.x = out.y = out.around = out.along = 0
  out.lit[0] = out.lit[1] = out.lit[2] = 0
  let sum = 0
  for (let k = 0; k < 4; k++) {
    const row = r0 + (k >> 1)
    if (row < 0 || row >= H) continue
    const j = row * W + ((((c0 + (k & 1)) % W) + W) % W)
    if (!look.known[j]) continue
    const w = (k & 1 ? tx : 1 - tx) * (k >> 1 ? ty : 1 - ty)
    if (w <= 0) continue
    sum += w
    out.x += w * look.x[j]
    out.y += w * look.y[j]
    out.around += w * look.around[j]
    out.along += w * look.along[j]
    for (let q = 0; q < 3; q++) out.lit[q] += w * look.lit[j * 3 + q]
  }
  if (sum < 1e-3) return false
  out.x /= sum
  out.y /= sum
  out.around *= (mirrored ? -1 : 1) / sum
  out.along /= sum
  for (let q = 0; q < 3; q++) out.lit[q] /= sum
  return true
}

/** Value between the cells of a map that wraps around the limb. */
export function between(map: Float32Array, W: number, H: number, c: number, r: number): number {
  const x = c - 0.5
  const y = Math.min(H - 1, Math.max(0, r - 0.5))
  const c0 = Math.floor(x)
  const r0 = Math.min(H - 2, Math.floor(y))
  const tx = x - c0
  const ty = y - r0
  const at = (cc: number, rr: number) => map[rr * W + (((cc % W) + W) % W)]
  return (at(c0, r0) * (1 - tx) + at(c0 + 1, r0) * tx) * (1 - ty) + (at(c0, r0 + 1) * (1 - tx) + at(c0 + 1, r0 + 1) * tx) * ty
}

