/** Turns the cells of a garment into a mesh with its own texture. */
import type { ScanGarment, SurfaceMaps } from '@/avatar/types'
import { linearToLab, linearToSrgb, rgba } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { vertexNormals } from '@/core/mesh'
import { rasterTriangles } from '@/core/raster'
import type { FoundGarment } from '@/fit/garments'
import { normalsOf, type Shell } from '@/fit/shell'
import { armholes } from './armhole'
import { emptyTally, shownLight } from './asShown'
import type { Back } from './back'
import type { ClothesBake } from './clothes'
import type { Cut } from './cuts'
import { threadAt } from './fray'
import { lightMap } from './glow'
import type { Look } from './look'
import { reliefMap } from './relief'
import { between, pick, type Sample } from './sample'
import { grow } from './skin'
import { TORN } from './lit'
import { CELL, cellAt } from './unroll'

/** How much deeper cloth lies below other garments, in metres. */
const TUCK = 0.003
const LARGEST = 4096

const BYTES = Uint8Array.from({ length: 8193 }, (_, i) => Math.round(255 * linearToSrgb((i / 8192) ** 2)))
/** Byte for a linear value. The table is even in the square root, which keeps dark colours exact. */
const toByte = (v: number) => BYTES[(Math.sqrt(v < 0 ? 0 : v > 1 ? 1 : v) * 8192 + 0.5) | 0]

export function sew(input: ClothesBake, garment: FoundGarment, cuts: Cut[], backs: Back[], shape: Float32Array): ScanGarment | null {
  const { shell, unrolled, looks, shot, rest, garments } = input
  const { corners } = unrolled
  const { partOf } = shell
  const T = shell.triangles

  // the triangles that carry any of it, and their place in the layout
  const mine: number[] = []
  for (let t = 0; t < partOf.length; t++) {
    const { roll } = looks[partOf[t]]
    const { mask, fray } = cuts[partOf[t]]
    let some = 0
    for (let k = 0; k < 3; k++) {
      const i = cellAt(roll, corners[(t * 3 + k) * 2], corners[(t * 3 + k) * 2 + 1])
      some = Math.max(some, mask[i], fray?.zone[i] ?? 0)
    }
    if (some > 0.05) mine.push(t)
  }
  if (mine.length < 40) return null
  const { shift, width: wide, height: tall } = pack(shell, mine)
  const texel = Math.max(textureStep(looks), wide / LARGEST, tall / LARGEST)
  const width = Math.ceil(wide / texel / 4) * 4
  const height = Math.ceil(tall / texel / 4) * 4

  // one vertex per pair of point and texture corner
  const numbers = new Map<number, number>()
  const owner: number[] = []
  const uvs: number[] = []
  const triangles = new Uint32Array(mine.length * 3)
  mine.forEach((t, n) => {
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k]
      const q = shell.corners[t * 3 + k]
      const key = v * 65536 * 4 + q
      let i = numbers.get(key)
      if (i === undefined) {
        numbers.set(key, (i = owner.length))
        owner.push(v)
        const [x, y] = shift[shell.pieces[t]]
        uvs.push((shell.uv[q * 2] + x) / wide, (shell.uv[q * 2 + 1] + y) / tall)
      }
      triangles[n * 3 + k] = i
    }
  })

  // the shape, a little deeper below other garments
  const depth = new Float32Array(shell.count)
  const lies = garments.map((g) => g.layer > garment.layer)
  for (const t of mine)
    for (let k = 0; k < 3; k++) {
      const cut = cuts[partOf[t]]
      const i = cellAt(looks[partOf[t]].roll, corners[(t * 3 + k) * 2], corners[(t * 3 + k) * 2 + 1])
      if (cut.cover[i] === 2) depth[T[t * 3 + k]] = TUCK * (0.4 + 0.6 * smoothstep(0, 6, cut.under[i]))
      // beyond its upper edge too, or the triangles across that edge would come out through the shirt
      else if (!cut.cover[i] && lies[backs[partOf[t]].label[i]]) depth[T[t * 3 + k]] = TUCK
    }
  const outward = normalsOf(shell, shape)
  const points = shape.map((x, i) => x - outward[i] * depth[(i / 3) | 0])
  const normals = vertexNormals(points, T)

  const color = rgba(width, height)
  const covered = new Uint8Array(width * height)
  const most = new Float32Array(mine.length)
  const uv = Float32Array.from(uvs)
  const scaled = (w: number, h: number) => uv.map((x, i) => (i % 2 ? (1 - x) * h : x * w))
  const calm = strength(looks, backs, garments.indexOf(garment))
  const got: Sample = { x: 0, y: 0, lit: [1, 1, 1], around: 0, along: 0 }
  const rgb = [0, 0, 0]
  const armhole = garment.slot === 'shoes' ? null : armholes(input, cuts)
  const tallies = looks.map(({ roll }) => emptyTally(roll.triangle.length))
  rasterTriangles(scaled(width, height), 2, triangles, width, height, (pixel, n, b0, b1, b2) => {
    const t = mine[n]
    const part = partOf[t]
    const cut = cuts[part]
    const { roll } = looks[part]
    const c = b0 * corners[t * 6] + b1 * corners[t * 6 + 2] + b2 * corners[t * 6 + 4]
    const r = b0 * corners[t * 6 + 1] + b1 * corners[t * 6 + 3] + b2 * corners[t * 6 + 5]
    const i = cellAt(roll, c, r)
    covered[pixel] = 1
    const o = pixel * 4
    const { fill } = cut
    if (fill.share[i] < 0) return
    let sum0 = 0
    let sum1 = 0
    let sum2 = 0
    let weight = 0
    for (const second of [0, 1] as const) {
      const share = second ? 1 - fill.share[i] : fill.share[i]
      if (share <= 0) continue
      const from = fill.other[i] ? fill.other[i] - 1 : part
      if (!pick(looks[from], fill, i, second, c - Math.floor(c) - 0.5, r - Math.floor(r) - 0.5, got)) continue
      shot.color(got.x, got.y, rgb)
      // calm tone here against the tone there
      const j = (second ? fill.r2[i] * looks[from].roll.columns + fill.c2[i] : fill.r1[i] * looks[from].roll.columns + fill.c1[i]) * 3
      const own = from === part && j === i * 3
      if (!own) {
        const there = backs[from].tone
        const { soft } = looks[from]
        const as = cut.as[i]
        const painted = as >= 0 && !!backs[part].painted?.[as]
        const itself = !painted && near(as, j / 3, looks[from].roll.columns) && !(as >= 0 && jumps(there, j, backs[part].tone, as * 3))
        for (let k = 0; k < 3; k++) {
          const calmest = Math.max(1e-3, there[j + k])
          if (!itself) {
            // folds and creases of one place look like stains on another, so little more than the weave comes along
            const weave = Math.log(Math.max(1e-4, rgb[k] / got.lit[k]) / Math.max(1e-3, soft[j + k]))
            const stain = Math.log(Math.max(1e-3, soft[j + k]) / calmest)
            rgb[k] = got.lit[k] * calmest * Math.exp(calm * Math.tanh(weave / calm) + (painted ? 0 : STAIN * calm * Math.tanh(stain / calm)))
          }
          if (as < 0) continue
          // brighter only up to a limit, because that enlarges the noise. Threads of a white scarf on a black sleeve have to be black
          rgb[k] *= Math.min(painted ? 200 : 6, Math.max(1 / 200, backs[part].tone[as * 3 + k] / calmest))
        }
      }
      sum0 += (share * rgb[0]) / got.lit[0]
      sum1 += (share * rgb[1]) / got.lit[1]
      sum2 += (share * rgb[2]) / got.lit[2]
      weight += share
    }
    if (!weight) return
    color.data[o] = toByte(sum0 / weight)
    color.data[o + 1] = toByte(sum1 / weight)
    color.data[o + 2] = toByte(sum2 / weight)
    let inside = between(cut.mask, roll.columns, roll.rows, c, r)
    if (armhole) {
      const [p, q, s] = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]]
      const sure = b0 * armhole.sure[p] + b1 * armhole.sure[q] + b2 * armhole.sure[s]
      if (sure > 0) inside += (b0 * armhole.inside[p] + b1 * armhole.inside[q] + b2 * armhole.inside[s] - inside) * sure
    }
    let byte = Math.round(255 * Math.min(1, Math.max(0, inside)))
    if (cut.fray?.zone[i]) {
      const [l, a, b] = linearToLab(sum0 / weight, sum1 / weight, sum2 / weight)
      byte = Math.max(TORN, Math.round(255 * threadAt(cut.fray, l, a, b)))
    }
    color.data[o + 3] = byte
    if (byte > 100) {
      const { own, texels } = tallies[part]
      own[i * 3] += sum0 / weight
      own[i * 3 + 1] += sum1 / weight
      own[i * 3 + 2] += sum2 / weight
      texels[i]++
    }
    if (byte > most[n]) most[n] = byte
  })
  grow(color, covered, 6)

  const relief = reliefMap(input, cuts, mine, triangles, uv, points, normals, Math.ceil(width / 2), Math.ceil(height / 2), owner)

  const maps: SurfaceMaps = { color, normal: relief, extra: null, light: lightMap(input, garments.indexOf(garment), mine, triangles, uv, width, height, shownLight(input, garments.indexOf(garment), cuts, points, tallies)) }

  // leave out what is transparent all over
  const kept: number[] = []
  mine.forEach((_, n) => {
    if (most[n] >= 128) kept.push(triangles[n * 3], triangles[n * 3 + 1], triangles[n * 3 + 2])
  })
  if (kept.length < 120) return null
  const renumber = new Int32Array(owner.length).fill(-1)
  const list: number[] = []
  const indices = Uint32Array.from(kept, (i) => {
    if (renumber[i] < 0) {
      renumber[i] = list.length
      list.push(i)
    }
    return renumber[i]
  })
  const { ids, weights } = shell.binding
  const count = list.length
  const out: ScanGarment = {
    id: garment.id,
    label: garment.label,
    slot: garment.slot,
    layer: garment.layer,
    bindIds: new Uint16Array(count * 3),
    bindWeights: new Float32Array(count * 3),
    offsets: new Float32Array(count * 3),
    uvs: new Float32Array(count * 2),
    indices,
    bones: new Uint16Array(count * 4),
    weights: new Float32Array(count * 4),
    maps,
    roughness: garment.slot === 'shoes' ? 0.55 : 0.85,
  }
  list.forEach((i, n) => {
    const v = owner[i]
    for (let c = 0; c < 3; c++) {
      out.bindIds[n * 3 + c] = ids[v * 3 + c]
      out.bindWeights[n * 3 + c] = weights[v * 3 + c]
      let bound = 0
      for (let k = 0; k < 3; k++) bound += weights[v * 3 + k] * rest[ids[v * 3 + k] * 3 + c]
      out.offsets[n * 3 + c] = points[v * 3 + c] - bound
    }
    out.uvs[n * 2] = uv[i * 2]
    out.uvs[n * 2 + 1] = uv[i * 2 + 1]
    for (let k = 0; k < 4; k++) {
      out.bones[n * 4 + k] = shell.bones[v * 4 + k]
      out.weights[n * 4 + k] = shell.weights[v * 4 + k]
    }
  })
  return out
}

/** Difference in brightness (in logs) between neighbours from which on they are not one cloth. */
const JUMP = 0.8
/** Share of the coarser differences of copied cloth that is kept. */
const STAIN = 0.2

const near = (i: number, j: number, W: number) => i === j || (i >= 0 && Math.abs(((i / W) | 0) - ((j / W) | 0)) <= 1 && Math.abs((i % W) - (j % W)) <= 1)

/** Whether two calm tones are those of different cloths: at the edge of a scarf the picture of one says nothing about the other. */
export function jumps(a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number): boolean {
  let off = 0
  for (let k = 0; k < 3; k++) off += Math.log((a[i + k] + 0.004) / (b[j + k] + 0.004))
  return Math.abs(off) > 3 * JUMP
}

/** How strongly the weave of a garment stands out from its calm tone, as a logarithm. */
function strength(looks: Look[], backs: Back[], index: number): number {
  const values: number[] = []
  looks.forEach(({ known, mixed, label, own }, part) => {
    const { tone } = backs[part]
    for (let i = 0; i < known.length; i += 5) {
      if (!known[i] || mixed[i] || label[i] !== index) continue
      const [a, b] = [own, tone].map((m) => 0.21 * m[i * 3] + 0.72 * m[i * 3 + 1] + 0.07 * m[i * 3 + 2])
      values.push(Math.abs(Math.log(Math.max(1e-4, a) / Math.max(1e-4, b))))
    }
  })
  return values.length ? Math.max(0.03, 1.6 * values.sort((a, b) => a - b)[values.length >> 1]) : 0.1
}

/** Space around the pieces of the texture, in metres. */
const MARGIN = 0.008

/** Places the used pieces of the layout next to each other. Returns how far each one moves, and the size of all. */
function pack({ uv, corners, pieces }: Shell, triangles: number[]): { shift: [number, number][]; width: number; height: number } {
  const boxes: number[][] = []
  for (const t of triangles) {
    const b = (boxes[pieces[t]] ??= [Infinity, Infinity, -Infinity, -Infinity])
    for (let k = 0; k < 3; k++) {
      const q = corners[t * 3 + k] * 2
      b[0] = Math.min(b[0], uv[q])
      b[1] = Math.min(b[1], uv[q + 1])
      b[2] = Math.max(b[2], uv[q])
      b[3] = Math.max(b[3], uv[q + 1])
    }
  }
  const size = (p: number, c: 0 | 1) => boxes[p][c + 2] - boxes[p][c] + 2 * MARGIN
  const order = boxes.map((_, p) => p).filter((p) => boxes[p]).sort((a, b) => size(b, 1) - size(a, 1))
  const area = order.reduce((s, p) => s + size(p, 0) * size(p, 1), 0)
  // shelves as wide as the widest piece, or as makes the whole about square
  const width = Math.max(1.15 * Math.sqrt(area), ...order.map((p) => size(p, 0)))
  const shift: [number, number][] = []
  let [x, y, shelf, used] = [0, 0, 0, 0]
  for (const p of order) {
    if (x > 0 && x + size(p, 0) > width) [x, y, shelf] = [0, y + shelf, 0]
    shift[p] = [x + MARGIN - boxes[p][0], y + MARGIN - boxes[p][1]]
    x += size(p, 0)
    shelf = Math.max(shelf, size(p, 1))
    used = Math.max(used, x)
  }
  return { shift, width: used, height: y + shelf }
}

/** Metres per texel: a little finer than the pixels of the photo at the distance of the person. */
function textureStep(looks: Look[]): number {
  // cells are 2 mm wide: compare with the pixels between them
  let sum = 0
  let n = 0
  for (const { roll, known, x, y } of looks)
    for (let i = roll.columns; i < known.length; i += 7) {
      if (!known[i] || !known[i - roll.columns]) continue
      sum += Math.hypot(x[i] - x[i - roll.columns], y[i] - y[i - roll.columns])
      n++
    }
  const pixel = n ? CELL / Math.max(1e-3, sum / n) : 0.002
  return Math.min(0.0014, Math.max(0.00045, pixel * 0.85))
}

