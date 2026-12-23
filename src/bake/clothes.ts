/**
 * Clothes of the person in the photo as separate garments: a mesh that follows the body, and textures without
 * the light of the photo. The side that the photo does not show takes its picture and its folds from the
 * places the quilting points to.
 */
import type { ScanGarment } from '@/avatar/types'
import { linearToSrgb, rgba, samplePlane, type Rgba } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { subdivideQuads, triangulate, applyStencil, vertexNormals } from '@/core/mesh'
import { rasterTriangles } from '@/core/raster'
import type { FoundGarment } from '@/fit/garments'
import type { Patch } from '@/fit/patch'
import type { Crop } from '@/photo/types'
import { backOf, usualTones, type Back } from './back'
import { blur, type Look } from './look'
import { compose, type Fill } from './quilt'
import { pairShoes } from './shoes'
import type { Shot } from './shot'
import { grow } from './skin'
import { encodeNormal, uvGradients } from './tangent'
import { CELL, TRUNK, type Roll, type Unrolled } from './unroll'

/** Where every quad of the clothes template lies on the cloth, in metres with y up (suit.pack). */
export interface SuitLayout {
  uv: Float32Array
  corners: ArrayLike<number>
}

export interface ClothesBake {
  patch: Patch
  layout: SuitLayout
  unrolled: Unrolled
  looks: Look[]
  shot: Shot
  garments: FoundGarment[]
  /** The view in which the garments were found. */
  crop: Crop
  /** Base vertices at rest, with everything the controls cannot express. */
  rest: Float32Array
  /** One point per point of the patch at rest: the smooth body, and the cloth around it. */
  body: Float32Array
  outer: Float32Array
}

/** How far garments go on below the ones above them, in metres. */
const OVERLAP = 0.08
/** How much deeper they lie there. */
const TUCK = 0.003
const LARGEST = 4096

/** One roll of one garment: which cells it covers and where their picture comes from. */
interface Cut {
  /** 0 outside, 1 seen or filled, 2 below another garment. */
  cover: Uint8Array
  /** Cells below the hem of the garment above. */
  under: Uint8Array
  fill: Fill
  /** Edge of the parts the photo does not show, and of those below other garments. */
  mask: Float32Array
  tucked: Float32Array
}

export function bakeClothes(input: ClothesBake): ScanGarment[] {
  const { looks, garments, unrolled } = input
  const shoe = garments.findIndex((g) => g.slot === 'shoes')
  const usual = usualTones(looks, garments.length)
  const limbs = looks.slice(0, FEET)
  const backs = limbs.map((look) => backOf(look, usual))
  const fills = limbs.map((look, k) => compose(look, backs[k]))
  const feet = looks.slice(FEET)
  for (const { back, fill } of pairShoes(
    feet,
    feet.map(({ roll }) => heightsOf(roll, input)),
    shoe,
  )) {
    backs.push(back)
    fills.push(fill)
  }
  const points = shoes(input, backs, shoe, closed({ ...input, outer: slim(input) }, backs, fills))
  const cuts = garments.map((g, index) => cutsOf(index, g, garments, backs, fills, unrolled, looks))
  return garments.flatMap((g, index) => sew(input, g, cuts[index], backs, points) ?? [])
}

/** Number of the first of the two rolls with feet. */
const FEET = 5

/** Height at rest of every cell. */
function heightsOf({ triangle, b1, b2 }: Roll, { patch, outer }: ClothesBake): Float32Array {
  const y = (t: number, k: number) => outer[patch.triangles[t * 3 + k] * 3 + 1]
  return Float32Array.from(triangle, (t, i) => (t < 0 ? 0 : (1 - b1[i] - b2[i]) * y(t, 0) + b1[i] * y(t, 1) + b2[i] * y(t, 2)))
}

/** Column and row of a place on a roll as the index of its cell, or of the nearest one that has cloth. */
function cellAt({ columns, rows, near }: Roll, c: number, r: number): number {
  const i = Math.min(rows - 1, Math.max(0, Math.floor(r))) * columns + (((Math.floor(c) % columns) + columns) % columns)
  return near[i] < 0 ? i : near[i]
}

/** Lets the folds run on around the back: what the photo does not show gets the relief of the places it copies. */
function closed({ patch, unrolled, looks, outer }: ClothesBake, backs: Back[], fills: Fill[]): Float32Array {
  const edges = patch.edges(outer)
  const smooth = taubin(outer, edges, 40)
  const normals = patch.normals(smooth)
  const relief = Float32Array.from({ length: patch.count }, (_, v) => {
    let d = 0
    for (let c = 0; c < 3; c++) d += (outer[v * 3 + c] - smooth[v * 3 + c]) * normals[v * 3 + c]
    return Math.min(0.015, Math.max(-0.015, d))
  })
  const T = patch.triangles
  const maps = looks.map(({ roll }) =>
    roll.triangle.length
      ? Float32Array.from(roll.triangle, (t, i) => (t < 0 ? 0 : (1 - roll.b1[i] - roll.b2[i]) * relief[T[t * 3]] + roll.b1[i] * relief[T[t * 3 + 1]] + roll.b2[i] * relief[T[t * 3 + 2]]))
      : new Float32Array(0),
  )
  const seenMaps = looks.map((l) => blur(Float32Array.from(l.known), l.roll.columns, l.roll.rows, 2))
  const seen = new Float32Array(patch.count).fill(-1)
  let copied = new Float32Array(patch.count)
  for (let t = 0; t < unrolled.partOf.length; t++)
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k]
      if (seen[v] >= 0) continue
      const part = unrolled.partOf[t]
      const { roll } = looks[part]
      const i = cellAt(roll, unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1])
      seen[v] = smoothstep(0.3, 0.7, seenMaps[part][i])
      const fill = fills[part]
      if (fill.share[i] < 0 || backs[part].label[i] < 0) continue
      const from = fill.other[i] ? fill.other[i] - 1 : part
      const at = (c: number, r: number) => maps[from][r * looks[from].roll.columns + c]
      copied[v] = 0.9 * (at(fill.c1[i], fill.r1[i]) * fill.share[i] + (fill.share[i] < 1 ? at(fill.c2[i], fill.r2[i]) * (1 - fill.share[i]) : 0))
    }
  for (let round = 0; round < 3; round++) {
    const next = copied.slice()
    for (let v = 0; v < patch.count; v++) {
      let sum = 0
      for (let e = edges.start[v]; e < edges.start[v + 1]; e++) sum += copied[edges.list[e]]
      next[v] = 0.5 * copied[v] + (0.5 * sum) / (edges.start[v + 1] - edges.start[v])
    }
    copied = next
  }
  return outer.map((x, i) => {
    const v = (i / 3) | 0
    const s = Math.max(0, seen[v])
    return x * s + (smooth[i] + normals[i] * copied[v]) * (1 - s)
  })
}

/** How far sleeves can stand off, in metres. */
const SLEEVE = 0.045

/** Cloth that hangs from a bent elbow in the photo must not turn into a sack when the arm is straight. */
function slim({ patch, unrolled, body, outer }: ClothesBake): Float32Array {
  const arm = new Uint8Array(patch.count)
  for (let t = 0; t < unrolled.partOf.length; t++) if (unrolled.partOf[t] === 1 || unrolled.partOf[t] === 2) for (let k = 0; k < 3; k++) arm[patch.triangles[t * 3 + k]] = 1
  const out = outer.slice()
  for (let v = 0; v < patch.count; v++) {
    if (!arm[v]) continue
    const d = [0, 1, 2].map((c) => outer[v * 3 + c] - body[v * 3 + c])
    const l = Math.hypot(d[0], d[1], d[2])
    if (l < 1e-5) continue
    const k = (SLEEVE * Math.tanh(l / SLEEVE)) / l
    for (let c = 0; c < 3; c++) out[v * 3 + c] = body[v * 3 + c] + d[c] * k
  }
  return out
}

/** Thickness of a sole in metres. */
const SOLE = 0.012

/** Shoes have no arches: a flat sole, and sides that come down to it. */
function shoes({ patch, unrolled, looks }: ClothesBake, backs: Back[], shoe: number, points: Float32Array): Float32Array {
  if (shoe < 0) return points
  const out = points.slice()
  const normals = patch.normals(points)
  const done = new Uint8Array(patch.count)
  for (let t = 0; t < unrolled.partOf.length; t++) {
    const part = unrolled.partOf[t]
    if (part < FEET) continue
    for (let k = 0; k < 3; k++) {
      const v = patch.triangles[t * 3 + k]
      if (done[v]) continue
      done[v] = 1
      const i = cellAt(looks[part].roll, unrolled.corners[(t * 3 + k) * 2], unrolled.corners[(t * 3 + k) * 2 + 1])
      if (backs[part].label[i] !== shoe) continue
      const y = points[v * 3 + 1]
      const down = smoothstep(-0.2, -0.75, normals[v * 3 + 1])
      const low = Math.max(down * smoothstep(0.07, 0.045, y), smoothstep(0.03, 0.002, y))
      out[v * 3 + 1] = y + (-SOLE - y) * low
      // the edge of the sole stands out a little
      const rim = 0.004 * low * (1 - down)
      out[v * 3] += normals[v * 3] * rim
      out[v * 3 + 2] += normals[v * 3 + 2] * rim
    }
  }
  return out
}

/** Smoothing that keeps the volume. */
function taubin(points: Float32Array, { start, list }: { start: ArrayLike<number>; list: ArrayLike<number> }, rounds: number): Float32Array {
  let now = points.slice()
  let next = points.slice()
  for (let round = 0; round < rounds * 2; round++) {
    const amount = round % 2 ? -0.62 : 0.6
    for (let v = 0; v < points.length / 3; v++) {
      const count = start[v + 1] - start[v]
      if (!count) continue
      let x = 0
      let y = 0
      let z = 0
      for (let e = start[v]; e < start[v + 1]; e++) {
        const o = list[e] * 3
        x += now[o]
        y += now[o + 1]
        z += now[o + 2]
      }
      next[v * 3] = now[v * 3] + amount * (x / count - now[v * 3])
      next[v * 3 + 1] = now[v * 3 + 1] + amount * (y / count - now[v * 3 + 1])
      next[v * 3 + 2] = now[v * 3 + 2] + amount * (z / count - now[v * 3 + 2])
    }
    ;[now, next] = [next, now]
  }
  return now
}

function copyFill(f: Fill): Fill {
  return { c1: f.c1.slice(), r1: f.r1.slice(), c2: f.c2.slice(), r2: f.r2.slice(), flips: f.flips.slice(), share: f.share.slice(), other: f.other.slice() }
}

/** Cells of one garment on every roll, with a margin below the garments that lie over it. */
function cutsOf(index: number, garment: FoundGarment, all: FoundGarment[], backs: Back[], fills: Fill[], unrolled: Unrolled, looks: Look[]): Cut[] {
  const above = all.map((g) => g.layer > garment.layer)
  const cuts = looks.map(({ roll }, part): Cut => {
    const { columns: W, rows: H } = roll
    const { label } = backs[part]
    const cover = Uint8Array.from(label, (l) => (l === index ? 1 : 0))
    const under = new Uint8Array(W * H)
    let fill = fills[part]
    // feet are rolled out along the foot: "above" means nothing there
    if (part < FEET) {
      const reach = Math.round(OVERLAP / CELL)
      for (let c = 0; c < W; c++)
        for (let r = 1; r < H; r++) {
          const hem = r * W + c
          if (label[hem] !== index || label[hem - W] < 0 || !above[label[hem - W]]) continue
          if (fill === fills[part]) fill = copyFill(fill)
          for (let d = 1; d <= reach && r - d >= 0; d++) {
            const i = hem - d * W
            if (label[i] < 0 || !above[label[i]]) break
            let from = hem + (d - 1) * W
            if (from >= W * H || label[from] !== index) from = hem
            cover[i] = 2
            under[i] = d
            point(fill, i, fills[part], from)
          }
        }
    }
    return { cover, under, fill, mask: new Float32Array(0), tucked: new Float32Array(0) }
  })
  if (garment.slot === 'bottom') raise(index, above, cuts, backs, fills, unrolled, looks)
  cuts.forEach((cut, part) => {
    const { columns: W, rows: H } = looks[part].roll
    cut.mask = blur(Float32Array.from(cut.cover, (v) => (v ? 1 : 0)), W, H, 1)
    cut.tucked = blur(Float32Array.from(cut.cover, (v) => (v === 2 ? 1 : 0)), W, H, 2)
  })
  return cuts
}

const point = (to: Fill, i: number, from: Fill, j: number) => {
  for (const key of ['c1', 'r1', 'c2', 'r2', 'flips', 'share', 'other'] as const) to[key][i] = from[key][j]
}

/** Trousers and skirts reach the waist, even when a long top hides their upper end. */
function raise(index: number, above: boolean[], cuts: Cut[], backs: Back[], fills: Fill[], unrolled: Unrolled, looks: Look[]): void {
  const trunk = looks[TRUNK].roll
  const { columns: W, rows: H } = trunk
  // rows of the trunk count down to the crotch
  const waist = H - Math.round((0.27 * unrolled.crotch) / CELL)
  const { label } = backs[TRUNK]
  for (let c = 0; c < W; c++) {
    let hem = -1
    for (let r = Math.max(0, waist); r < H && hem < 0; r++) if (cuts[TRUNK].cover[r * W + c]) hem = r
    if (hem === waist) continue
    if (cuts[TRUNK].fill === fills[TRUNK]) cuts[TRUNK].fill = copyFill(fills[TRUNK])
    const { fill, cover, under } = cuts[TRUNK]
    for (let r = Math.max(0, waist); r < (hem < 0 ? H : hem); r++) {
      const i = r * W + c
      if (label[i] < 0 || !above[label[i]]) continue
      if (hem >= 0) {
        // go on mirroring what is there
        const from = Math.min(H - 1, 2 * hem - r) * W + c
        point(fill, i, fill, cover[from] ? from : hem * W + c)
      } else {
        const leg = c >= W / 2 ? 3 : 4
        const { columns, rows } = looks[leg].roll
        const across = Math.min(columns - 1, Math.floor(((c + 0.5) / W) * columns))
        let start = -1
        for (let q = 0; q < rows && start < 0; q++) if (backs[leg].label[q * columns + across] === index) start = q
        if (start < 0) continue
        const down = Math.min(rows - 1, start + H - r)
        const from = (backs[leg].label[down * columns + across] === index ? down : start) * columns + across
        point(fill, i, fills[leg], from)
        if (!fill.other[i]) fill.other[i] = leg + 1
      }
      cover[i] = 2
      under[i] = 40
    }
  }
}

/** Texture corners of the finely divided template, in the order of the patch's triangles. */
let divided: { layout: SuitLayout; uv: Float32Array; triangles: Uint32Array } | null = null
function divide(layout: SuitLayout): { uv: Float32Array; triangles: Uint32Array } {
  if (divided?.layout === layout) return divided
  let { uv } = layout
  let corners: Uint32Array = Uint32Array.from(layout.corners)
  for (let level = 0; level < 2; level++) {
    const fine = subdivideQuads(corners, uv.length / 2, 'linear')
    uv = applyStencil(fine.stencil, uv, 2)
    corners = fine.quads
  }
  divided = { layout, uv, triangles: triangulate(corners) }
  return divided
}

const BYTES = Uint8Array.from({ length: 8193 }, (_, i) => Math.round(255 * linearToSrgb((i / 8192) ** 2)))
/** Byte for a linear value. The table is even in the square root, which keeps dark colours exact. */
const toByte = (v: number) => BYTES[(Math.sqrt(v < 0 ? 0 : v > 1 ? 1 : v) * 8192 + 0.5) | 0]

function sew(input: ClothesBake, garment: FoundGarment, cuts: Cut[], backs: Back[], shape: Float32Array): ScanGarment | null {
  const { patch, layout, unrolled, looks, shot, rest, crop, garments } = input
  const { partOf, corners } = unrolled
  const T = patch.triangles
  const flat = divide(layout)

  // the triangles that carry any of it, and their place in the layout
  const mine: number[] = []
  for (let t = 0; t < partOf.length; t++) {
    const { roll } = looks[partOf[t]]
    const { cover } = cuts[partOf[t]]
    let some = 0
    for (let k = 0; k < 3; k++) some += cover[cellAt(roll, corners[(t * 3 + k) * 2], corners[(t * 3 + k) * 2 + 1])]
    if (some) mine.push(t)
  }
  if (mine.length < 40) return null
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const t of mine)
    for (let k = 0; k < 3; k++) {
      const q = flat.triangles[t * 3 + k] * 2
      x0 = Math.min(x0, flat.uv[q])
      x1 = Math.max(x1, flat.uv[q])
      y0 = Math.min(y0, flat.uv[q + 1])
      y1 = Math.max(y1, flat.uv[q + 1])
    }
  const margin = 0.008
  ;[x0, y0, x1, y1] = [x0 - margin, y0 - margin, x1 + margin, y1 + margin]
  const texel = Math.max(textureStep(looks), (x1 - x0) / LARGEST, (y1 - y0) / LARGEST)
  const width = Math.ceil((x1 - x0) / texel / 4) * 4
  const height = Math.ceil((y1 - y0) / texel / 4) * 4

  // one vertex per pair of point and texture corner
  const numbers = new Map<number, number>()
  const owner: number[] = []
  const uvs: number[] = []
  const triangles = new Uint32Array(mine.length * 3)
  mine.forEach((t, n) => {
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k]
      const q = flat.triangles[t * 3 + k]
      const key = v * 65536 * 4 + q
      let i = numbers.get(key)
      if (i === undefined) {
        numbers.set(key, (i = owner.length))
        owner.push(v)
        uvs.push((flat.uv[q * 2] - x0) / (x1 - x0), (flat.uv[q * 2 + 1] - y0) / (y1 - y0))
      }
      triangles[n * 3 + k] = i
    }
  })

  // the shape, a little deeper below other garments
  const depth = new Float32Array(patch.count)
  for (const t of mine)
    for (let k = 0; k < 3; k++) {
      const cut = cuts[partOf[t]]
      const i = cellAt(looks[partOf[t]].roll, corners[(t * 3 + k) * 2], corners[(t * 3 + k) * 2 + 1])
      if (cut.cover[i] === 2) depth[T[t * 3 + k]] = TUCK * smoothstep(0, 6, cut.under[i])
    }
  const outward = patch.normals(shape)
  const points = shape.map((x, i) => x - outward[i] * depth[(i / 3) | 0])
  const normals = vertexNormals(points, T)

  const color = rgba(width, height)
  const covered = new Uint8Array(width * height)
  const most = new Float32Array(mine.length)
  const uv = Float32Array.from(uvs)
  const scaled = (w: number, h: number) => uv.map((x, i) => (i % 2 ? (1 - x) * h : x * w))
  const size = garment.share.width
  const toView = size / (2 * crop.half)
  const upper = garments.filter((g) => g.layer > garment.layer)
  const got: Sample = { x: 0, y: 0, lit: [1, 1, 1], around: 0, along: 0 }
  const rgb = [0, 0, 0]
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
    let alpha = -1
    const itself = looks[part].known[i] > 0 && cut.cover[i] === 1
    for (const second of [0, 1] as const) {
      const share = second ? 1 - fill.share[i] : fill.share[i]
      if (share <= 0) continue
      const from = fill.other[i] ? fill.other[i] - 1 : part
      if (!pick(looks[from], fill, i, second, c - Math.floor(c) - 0.5, r - Math.floor(r) - 0.5, got)) continue
      shot.color(got.x, got.y, rgb)
      // calm tone here against the tone there
      const j = (second ? fill.r2[i] * looks[from].roll.columns + fill.c2[i] : fill.r1[i] * looks[from].roll.columns + fill.c1[i]) * 3
      const own = from === part && j === i * 3
      if (!own && cut.cover[i] === 1) {
        const here = backs[part].tone
        const there = backs[from].tone
        for (let k = 0; k < 3; k++) rgb[k] *= Math.min(6, Math.max(0.16, here[i * 3 + k] / Math.max(1e-4, there[j + k])))
      }
      sum0 += (share * rgb[0]) / got.lit[0]
      sum1 += (share * rgb[1]) / got.lit[1]
      sum2 += (share * rgb[2]) / got.lit[2]
      weight += share
      if (itself && own) {
        const [u, v] = shot.toPhoto(got.x, got.y)
        const px = (u - crop.cx + crop.half) * toView
        const py = (v - crop.cy + crop.half) * toView
        alpha = samplePlane(garment.share, px, py)
        const over = cut.tucked[i]
        if (over > 0.02) for (const g of upper) alpha += samplePlane(g.share, px, py)
      }
    }
    if (!weight) return
    color.data[o] = toByte(sum0 / weight)
    color.data[o + 1] = toByte(sum1 / weight)
    color.data[o + 2] = toByte(sum2 / weight)
    if (alpha < 0) alpha = between(cut.mask, roll.columns, roll.rows, c, r) * 1.6 - 0.3
    const byte = Math.round(255 * Math.min(1, Math.max(0, alpha)))
    color.data[o + 3] = byte
    if (byte > most[n]) most[n] = byte
  })
  grow(color, covered, 6)

  const relief = reliefMap(input, cuts, mine, triangles, uv, points, normals, Math.ceil(width / 2), Math.ceil(height / 2), owner)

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
  const { ids, weights } = patch.binding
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
    maps: { color, normal: relief, extra: null },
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
      out.bones[n * 4 + k] = patch.bones[v * 4 + k]
      out.weights[n * 4 + k] = patch.weights[v * 4 + k]
    }
  })
  return out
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

interface Sample {
  x: number
  y: number
  lit: [number, number, number]
  around: number
  along: number
}

/** Place in the photo, light and slopes for one source of a cell; `fx`, `fy` are the place within the cell. */
function pick(look: Look, fill: Fill, i: number, second: 0 | 1, fx: number, fy: number, out: Sample): boolean {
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
function between(map: Float32Array, W: number, H: number, c: number, r: number): number {
  const x = c - 0.5
  const y = Math.min(H - 1, Math.max(0, r - 0.5))
  const c0 = Math.floor(x)
  const r0 = Math.min(H - 2, Math.floor(y))
  const tx = x - c0
  const ty = y - r0
  const at = (cc: number, rr: number) => map[rr * W + (((cc % W) + W) % W)]
  return (at(c0, r0) * (1 - tx) + at(c0 + 1, r0) * tx) * (1 - ty) + (at(c0, r0 + 1) * (1 - tx) + at(c0 + 1, r0 + 1) * tx) * ty
}

/** Folds finer than the mesh. */
function reliefMap({ patch, unrolled, looks }: ClothesBake, cuts: Cut[], mine: number[], triangles: Uint32Array, uv: Float32Array, points: Float32Array, normals: Float32Array, width: number, height: number, owner: number[]): Rgba {
  const { partOf, corners } = unrolled
  const T = patch.triangles
  const out = rgba(width, height)
  out.data.fill(255)
  for (let i = 0; i < out.data.length; i += 4) out.data[i] = out.data[i + 1] = 128
  const pointTris = Uint32Array.from(triangles, (i) => owner[i])
  const gradients = uvGradients(points, pointTris, uv, triangles)
  // the direction in which columns grow, per triangle
  const around = new Float32Array(mine.length * 3)
  mine.forEach((t, n) => {
    const [a, b, c] = [T[t * 3] * 3, T[t * 3 + 1] * 3, T[t * 3 + 2] * 3]
    const o = t * 6
    const [dc1, dr1, dc2, dr2] = [corners[o + 2] - corners[o], corners[o + 3] - corners[o + 1], corners[o + 4] - corners[o], corners[o + 5] - corners[o + 1]]
    const det = dc1 * dr2 - dc2 * dr1
    if (Math.abs(det) < 1e-9) return
    for (let k = 0; k < 3; k++) around[n * 3 + k] = ((points[b + k] - points[a + k]) * dr2 - (points[c + k] - points[a + k]) * dr1) / det
  })
  const covered = new Uint8Array(width * height)
  const got: Sample = { x: 0, y: 0, lit: [1, 1, 1], around: 0, along: 0 }
  const code = new Float64Array(3)
  const place = uv.map((x, i) => (i % 2 ? (1 - x) * height : x * width))
  rasterTriangles(place, 2, triangles, width, height, (pixel, n, b0, b1, b2) => {
    const t = mine[n]
    const part = partOf[t]
    const { fill } = cuts[part]
    const c = b0 * corners[t * 6] + b1 * corners[t * 6 + 2] + b2 * corners[t * 6 + 4]
    const r = b0 * corners[t * 6 + 1] + b1 * corners[t * 6 + 3] + b2 * corners[t * 6 + 5]
    const i = cellAt(looks[part].roll, c, r)
    covered[pixel] = 1
    if (fill.share[i] < 0) return
    let s = 0
    let q = 0
    let weight = 0
    for (const second of [0, 1] as const) {
      const share = second ? 1 - fill.share[i] : fill.share[i]
      if (share <= 0) continue
      if (!pick(looks[fill.other[i] ? fill.other[i] - 1 : part], fill, i, second, c - Math.floor(c) - 0.5, r - Math.floor(r) - 0.5, got)) continue
      s += share * got.around
      q += share * got.along
      weight += share
    }
    if (!weight) return
    s /= weight
    q /= weight
    const [a, b, d] = [T[t * 3] * 3, T[t * 3 + 1] * 3, T[t * 3 + 2] * 3]
    let nx = b0 * normals[a] + b1 * normals[b] + b2 * normals[d]
    let ny = b0 * normals[a + 1] + b1 * normals[b + 1] + b2 * normals[d + 1]
    let nz = b0 * normals[a + 2] + b1 * normals[b + 2] + b2 * normals[d + 2]
    const l = Math.hypot(nx, ny, nz) || 1
    nx /= l
    ny /= l
    nz /= l
    let ax = around[n * 3]
    let ay = around[n * 3 + 1]
    let az = around[n * 3 + 2]
    const an = ax * nx + ay * ny + az * nz
    ax -= an * nx
    ay -= an * ny
    az -= an * nz
    const al = Math.hypot(ax, ay, az)
    if (al < 1e-9) return
    ax /= al
    ay /= al
    az /= al
    let mx = nx + s * ax + q * (ay * nz - az * ny)
    let my = ny + s * ay + q * (az * nx - ax * nz)
    let mz = nz + s * az + q * (ax * ny - ay * nx)
    const ml = Math.hypot(mx, my, mz)
    mx /= ml
    my /= ml
    mz /= ml
    encodeNormal(gradients, n * 6, nx, ny, nz, mx, my, mz, code)
    for (let k = 0; k < 3; k++) out.data[pixel * 4 + k] = Math.round(127.5 * code[k] + 127.5)
  })
  grow(out, covered, 4)
  return out
}
