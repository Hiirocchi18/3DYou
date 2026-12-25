/**
 * How much light reaches each point of the hair from six sides. The hair and the body are laid into a coarse grid,
 * and light is followed through it along the axes once. The shader mixes the six values for any direction, which
 * gives soft self-shadow for every light without a shadow map of single strands.
 */
import { percentile } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { BodyField } from './field'
import { POINTS } from './strands'

/** Metres per cell at best, so that locks shade each other, and most cells, which keeps long hair fast. */
const FINEST = 0.0055
const MOST = 450000
/** Share of points that count as the outside of the hair, and the light that reaches them. */
const OUTSIDE = 0.16
const LIT = 0.12

/** Share of soft light at a point whose mean openness is `sky`. The hair material does the same sum. */
export const hairShade = (sky: number): number => clamp(smoothstep(0.02, 0.55, sky) * 1.8 + 0.36, 0, 1)

export function lightTable(positions: Float32Array, count: number, radii: Float32Array, field: BodyField, texels: number) {
  const before = new Uint8Array(texels * 4)
  const behind = new Uint8Array(texels * 4)
  if (!count) return { before, behind }
  const lo: Vec3 = [Infinity, Infinity, Infinity]
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity]
  const total = count * POINTS
  for (let i = 0; i < total; i++)
    for (let c = 0; c < 3; c++) {
      const v = positions[i * 3 + c]
      if (v < lo[c]) lo[c] = v
      if (v > hi[c]) hi[c] = v
    }
  // the body around the hair throws shade as well
  const pad = 0.05
  const span = lo.map((v, c) => hi[c] - v + 2 * pad)
  const cell = Math.max(FINEST, Math.cbrt((span[0] * span[1] * span[2]) / MOST))
  const size = span.map((v) => Math.min(200, Math.ceil(v / cell) + 1)) as Vec3
  const origin = lo.map((v) => v - pad) as Vec3
  const [nx, ny, nz] = size
  const slab = nx * ny
  const cells = slab * nz
  let dense: Float32Array = new Float32Array(cells)
  for (let s = 0; s < count; s++) {
    const w = (2 * radii[s]) / (cell * cell)
    for (let i = 1; i < POINTS; i++) {
      const o = (s * POINTS + i) * 3
      const [ax, ay, az] = [positions[o - 3], positions[o - 2], positions[o - 1]]
      const [bx, by, bz] = [positions[o], positions[o + 1], positions[o + 2]]
      const length = Math.hypot(bx - ax, by - ay, bz - az)
      const steps = Math.min(8, Math.ceil(length / cell))
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps
        const x = ((ax + (bx - ax) * t - origin[0]) / cell + 0.5) | 0
        const y = ((ay + (by - ay) * t - origin[1]) / cell + 0.5) | 0
        const z = ((az + (bz - az) * t - origin[2]) / cell + 0.5) | 0
        if (x < nx && y < ny && z < nz) dense[x + nx * y + slab * z] += (w * length) / steps
      }
    }
  }
  levelled(dense)
  dense = blur(dense, size)
  const solid = new Float32Array(cells)
  for (let z = 0, i = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, i++) if (field.at(origin[0] + x * cell, origin[1] + y * cell, origin[2] + z * cell) < -cell * 1.4) solid[i] = 2.5
  const hair = follow(dense, size)
  const skin = follow(solid, size)

  // How dark hair gets inside depends on how the strands were made, so it is measured against its own outside.
  const sample: number[] = []
  // the step shares no factor with the points of a strand, otherwise every sample would be the same point of its strand
  let stride = Math.max(1, Math.floor(total / 6000)) | 1
  if (stride % 3 === 0) stride += 2
  for (let i = 1; i < total; i += stride) {
    const j = Math.round((positions[i * 3] - origin[0]) / cell) + nx * Math.round((positions[i * 3 + 1] - origin[1]) / cell) + slab * Math.round((positions[i * 3 + 2] - origin[2]) / cell)
    if (i % POINTS > 3) sample.push(Math.min(...hair.map((g) => g[j])))
  }
  const k = sample.length ? Math.min(0.7, LIT / Math.max(0.05, percentile(sample, OUTSIDE))) : 0.7
  // the six values of a cell lie side by side, so that a point reads few places in memory
  const lit = new Float32Array(cells * 6)
  for (let g = 0; g < 6; g++) for (let i = 0, a = hair[g], b = skin[g]; i < cells; i++) lit[i * 6 + g] = Math.exp(-Math.min(9, a[i] * k) - b[i])

  for (let i = 0; i < total; i++) {
    const fx = Math.max(0, (positions[i * 3] - origin[0]) / cell)
    const fy = Math.max(0, (positions[i * 3 + 1] - origin[1]) / cell)
    const fz = Math.max(0, (positions[i * 3 + 2] - origin[2]) / cell)
    const x = Math.min(nx - 2, fx | 0)
    const y = Math.min(ny - 2, fy | 0)
    const z = Math.min(nz - 2, fz | 0)
    const tx = Math.min(1, fx - x)
    const ty = Math.min(1, fy - y)
    const tz = Math.min(1, fz - z)
    const j = (x + nx * y + slab * z) * 6
    const [w0, w1, w2, w3] = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty]
    let sum = 0
    for (let g = j; g < j + 6; g++) {
      const near = lit[g] * w0 + lit[g + 6] * w1 + lit[g + nx * 6] * w2 + lit[g + nx * 6 + 6] * w3
      const f = g + slab * 6
      const v = near + (lit[f] * w0 + lit[f + 6] * w1 + lit[f + nx * 6] * w2 + lit[f + nx * 6 + 6] * w3 - near) * tz
      sum += v
      if (g < j + 3) before[i * 4 + g - j] = v * 255
      else behind[i * 4 + g - j - 3] = v * 255
    }
    before[i * 4 + 3] = (sum / 6) * 255
    behind[i * 4 + 3] = 255
  }
  for (let s = 0; s < count; s++) {
    let length = 0
    for (let i = s * POINTS + 1; i < (s + 1) * POINTS; i++) length += Math.hypot(positions[i * 3] - positions[i * 3 - 3], positions[i * 3 + 1] - positions[i * 3 - 2], positions[i * 3 + 2] - positions[i * 3 - 1])
    if (length > LONG) for (const table of [before, behind]) even(table, s * POINTS * 4)
  }
  return { before, behind }
}

/** How much denser than usual hair may count, and the share of the cells with hair below which its usual density lies. */
const CROWDED = 1.4
/** No hair is packed closer than this many times that, not even where all of it comes together in a knot. */
const PACKED = 1.3
const USUAL = 0.6

/**
 * Where the photo shows hair many more strands are laid than elsewhere. Counted in full they would swallow all light on their very
 * surface, and a black lump would stand beside the hair that nobody has seen.
 */
function levelled(dense: Float32Array): void {
  const some: number[] = []
  const stride = Math.max(1, Math.floor(dense.length / 200000))
  for (let i = 0; i < dense.length; i += stride) if (dense[i] > 0) some.push(dense[i])
  if (some.length < 50) return
  const most = percentile(some, USUAL) * CROWDED
  for (let i = 0; i < dense.length; i++) if (dense[i] > most) dense[i] = most * Math.min(PACKED, 1 + (dense[i] / most - 1) * 0.15)
}

/**
 * Light runs a few centimetres along long hair before it leaves it. Without that, hair would be dark in one line where the
 * head curves in to the neck, like the edge of a haircut.
 */
const LONG = 0.15
const row = new Float32Array(POINTS * 4)
function even(table: Uint8Array, at: number): void {
  for (let i = 0; i < row.length; i++) row[i] = table[at + i]
  for (let round = 0; round < 6; round++)
    for (let c = 0; c < 4; c++) {
      let last = row[c]
      for (let i = 1; i < POINTS - 1; i++) {
        const now = row[i * 4 + c]
        row[i * 4 + c] = (last + 2 * now + row[i * 4 + 4 + c]) / 4
        last = now
      }
    }
  for (let i = 0; i < row.length; i++) table[at + i] = row[i]
}

/** Depth of material in front of each cell, seen from the six sides: +x, +y, +z, -x, -y, -z. */
function follow(dense: Float32Array, size: Vec3): Float32Array[] {
  const [nx, ny, nz] = size
  const slab = nx * ny
  const axes: [step: number, length: number, a: number, da: number, b: number, db: number][] = [[1, nx, ny, nx, nz, slab], [nx, ny, nx, 1, nz, slab], [slab, nz, nx, 1, ny, nx]]
  return [1, -1].flatMap((sign) =>
    axes.map(([step, length, a, da, b, db]) => {
      const depth = new Float32Array(dense.length)
      for (let i = 0; i < a; i++)
        for (let j = 0; j < b; j++) {
          let sum = 0
          for (let n = 0; n < length; n++) {
            const c = i * da + j * db + step * (sign > 0 ? length - 1 - n : n)
            // half of the own cell lies in front
            depth[c] = sum + dense[c] * 0.5
            sum += dense[c]
          }
        }
      return blur(depth, size)
    }),
  )
}

/** Mean of neighbours along each axis, which hides the grid. */
function blur(src: Float32Array, [nx, ny]: Vec3): Float32Array {
  let a = src
  for (const step of [1, nx, nx * ny]) {
    const out = new Float32Array(a.length)
    for (let i = 0; i < a.length; i++) out[i] = (a[i] * 2 + (a[i - step] ?? 0) + (a[i + step] ?? 0)) / 4
    a = out
  }
  return a
}
