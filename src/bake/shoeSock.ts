/**
 * Socks above low shoes, laid out around the ankle where the fitted shoes say that it is. A sock is a whole tube from inside
 * the shoe to some way up below the trousers, and its pattern goes on around the leg where the photo does not show it.
 */
import type { ScanGarment } from '@/avatar/types'
import { SIDES } from '@/body/skeleton'
import { gaussianBlur, rgba } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { closestOnTriangle, skinPositions, vertexNormals } from '@/core/mesh'
import type { FoundGarment } from '@/fit/garments'
import { facesOf, shapeShoe, type ShoePlan } from '@/fit/shoe'
import { lastOf, shoeSkin, toRest, type Last } from '@/fit/shoePose'
import type { ShoesInput } from './shoe'
import { evenLight } from './shoeLight'
import { bleed, closeSeam, copy, GAP, joinParts, layout, panelOf, paste, relief, WIDE, type Built, type Id, type Made, type Slot } from './shoeSheet'
import { completePair, middleOf, shootPanels, type Panel, type Picture, type ShoePhoto, type Surroundings } from './shoeSkin'
import { footIn, moveAlong, wrap } from './shoeWrap'
import { EPS } from './texels'

const FINE = { columns: 96, upper: 60 }
/** How far a sock goes on above what is seen of it and below the edge of the shoe, in metres. */
const ON = 0.05
const INSIDE = 0.02
/** How strong the hue of leather must be to tell it from the sock, and how near a colour comes to it, both as logs. */
const STRONG = 0.4
const NEAR = 0.3
/** Least share of the tube that must be seen. */
const LEAST = 0.003

function tubeOf(last: Last, plan: ShoePlan, side: 'l' | 'r', { rest, triangles, model, skinVertices, matrices }: ShoesInput, low: number): Built {
  const [upper] = shapeShoe(plan, last.form, FINE).sheets
  const { columns, rows, points: all } = upper
  const { bones, weights: usual } = shoeSkin(last, all)
  const foot = footIn(last, rest, triangles, model, skinVertices, bones)
  wrap(all, columns, rows, foot)
  const weights = moveAlong(all, columns, rows, usual, foot)
  const everywhere = toRest(last, all, { bones, weights })
  // what lies deep in the shoe is left out
  const W = columns + 1
  let first = 0
  while (first < rows - 8 && Array.from({ length: W }, (_, c) => everywhere[((first + 1) * W + c) * 3 + 1]).every((y) => y < low)) first++
  const own = { rest: everywhere.slice(first * W * 3), points: all.slice(first * W * 3), bones: bones.slice(first * W * 4), weights: weights.slice(first * W * 4) }
  const size = { columns, rows: rows - first }
  const faces = facesOf(size, 0, side === 'l')
  const posed = skinPositions(own.rest, own.bones, own.weights, matrices)
  const normals = vertexNormals(posed, faces)
  closeSeam(normals, columns, size.rows)
  return { id: 'upper', ...size, ...own, shape: own.points, posed, normals, faces }
}

/** Forgets the leather of the other shoe, which hides a sock when feet are crossed. */
function withoutLeather({ width, height, color, weight }: Panel, leather: number[]): void {
  const hue = (r: number, g: number, b: number) => [Math.log((r + EPS) / (g + EPS)), Math.log((b + EPS) / (g + EPS))]
  const [a, b] = hue(leather[0], leather[1], leather[2])
  if (Math.hypot(a, b) < STRONG) return
  const like = weight.map((w, i) => {
    const [c, d] = w ? hue(color[i * 3], color[i * 3 + 1], color[i * 3 + 2]) : [9, 9]
    return Math.hypot(a - c, b - d) < NEAR ? 1 : 0
  })
  // a sock may have the colour here and there
  const much = gaussianBlur({ width, height, data: like }, 14).data
  const some = gaussianBlur({ width, height, data: weight }, 14).data
  for (let i = 0; i < weight.length; i++) weight[i] *= 1 - smoothstep(0.5, 0.7, much[i] / Math.max(0.05, some[i]))
}

/** Goes on with a pattern around the leg, to and fro between the borders of what is known of every row. */
export function goOn({ width: w, height: h, color, weight }: Picture, usual: number[]): void {
  const runs = Array.from({ length: h }, (_, y) => {
    let [from, to, start] = [0, 0, -1]
    for (let x = 0; x <= w; x++) {
      const there = x < w && weight[y * w + x] > 0.5
      if (there && start < 0) start = x
      if (!there && start >= 0) {
        if (x - start > to - from) [from, to] = [start, x]
        start = -1
      }
    }
    return { from, to, y }
  })
  const longest = Math.max(...runs.map((r) => r.to - r.from))
  const good = runs.filter((r) => r.to - r.from > 0.4 * longest && r.to > r.from)
  if (!good.length) {
    for (let i = 0; i < weight.length; i++) if (weight[i] < 0.5) for (let k = 0; k < 3; k++) color[i * 3 + k] = usual[k]
    return
  }
  const [top, bottom] = [good[0].y, good[good.length - 1].y]
  const back = (v: number, low: number, size: number) => {
    const at = (((v - low) % (2 * size)) + 2 * size) % (2 * size)
    return low + (at < size ? at : 2 * size - 1 - at)
  }
  const before = color.slice()
  for (let y = 0; y < h; y++) {
    const v = back(y, top, bottom - top + 1)
    const next = good.reduce((best, r, n) => (Math.abs(r.y - v) < Math.abs(good[best].y - v) ? n : best), 0)
    const { from, to, y: row } = good[next]
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const share = smoothstep(0.2, 0.8, weight[i])
      if (share > 0.99) continue
      const j = row * w + back(x, from, to - from)
      for (let k = 0; k < 3; k++) color[i * 3 + k] = share * before[i * 3 + k] + (1 - share) * before[j * 3 + k]
    }
  }
}

/** The height at rest of every row in every column of the picture of a tube, from its top down. */
function heightsIn({ rest, columns, rows }: Built, { width, height }: Slot): Float32Array {
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const v = (1 - y / (height - 1)) * rows
    const r = Math.min(rows - 1, Math.floor(v))
    for (let x = 0; x < width; x++) {
      const u = (x / (width - 1)) * columns
      const c = Math.min(columns - 1, Math.floor(u))
      const at = (row: number, column: number) => rest[(row * (columns + 1) + column) * 3 + 1]
      out[y * width + x] = lerp(lerp(at(r, c), at(r, c + 1), u - c), lerp(at(r + 1, c), at(r + 1, c + 1), u - c), v - r)
    }
  }
  return out
}

/** Step between the rows of a level picture, in metres. */
const STEP = 0.0005

/** The picture with one height at rest in every row. On the sheet rows rise and fall around the ankle, and stripes would not. */
function levelled({ width: w, height: h, color, cover, weight, told }: Picture, heights: Float32Array, high: number, rows: number): Picture {
  const out: Picture = { width: w, height: rows, color: new Float32Array(w * rows * 3), cover: new Float32Array(w * rows).fill(1), weight: new Float32Array(w * rows), told: new Float32Array(w * rows) }
  for (let x = 0; x < w; x++) {
    let y = 0
    for (let r = 0; r < rows; r++) {
      const wanted = high - r * STEP
      while (y < h - 2 && heights[(y + 1) * w + x] > wanted) y++
      const [a, b] = [y * w + x, (y + 1) * w + x]
      if (heights[a] < wanted - 2 * STEP || heights[b] > wanted + 2 * STEP) continue
      const t = clamp((heights[a] - wanted) / Math.max(1e-6, heights[a] - heights[b]), 0, 1)
      const i = r * w + x
      for (let k = 0; k < 3; k++) out.color[i * 3 + k] = lerp(color[a * 3 + k], color[b * 3 + k], t)
      out.weight[i] = Math.min(weight[a], weight[b])
      out.told[i] = Math.min(told[a], told[b])
      out.cover[i] = Math.min(cover[a], cover[b])
    }
  }
  return out
}

/**
 * Hangs cloth on the skin right below it. Shoes hang on three far places so that they keep their shape, but what is pressed in
 * below trousers and shoes must know its own skin.
 */
function onSkin<T extends Pick<ScanGarment, 'bindIds' | 'bindWeights' | 'offsets'>>(garment: T, { rest, triangles, skinVertices }: ShoesInput): T {
  const { bindIds, bindWeights, offsets } = garment
  const around = new Map<number, number[]>()
  for (let i = 0; i < triangles.length; i++) {
    const v = triangles[i]
    if (v >= skinVertices || rest[v * 3 + 1] > 0.35) continue
    const list = around.get(v)
    if (list) list.push(i - (i % 3))
    else around.set(v, [i - (i % 3)])
  }
  const skin = [...around.keys()]
  const bary = [0, 0, 0]
  const out = { ...garment, bindIds: bindIds.slice(), bindWeights: bindWeights.slice(), offsets: offsets.slice() }
  for (let i = 0; i < offsets.length; i += 3) {
    const [x, y, z] = [0, 1, 2].map((k) => offsets[i + k] + [0, 1, 2].reduce((sum, c) => sum + bindWeights[i + c] * rest[bindIds[i + c] * 3 + k], 0))
    let [near, least] = [skin[0], Infinity]
    for (const v of skin) {
      const d = (rest[v * 3] - x) ** 2 + (rest[v * 3 + 1] - y) ** 2 + (rest[v * 3 + 2] - z) ** 2
      if (d < least) [near, least] = [v, d]
    }
    least = Infinity
    for (const t of around.get(near) ?? []) {
      const [a, b, c] = [triangles[t] * 3, triangles[t + 1] * 3, triangles[t + 2] * 3]
      const d = closestOnTriangle(x, y, z, rest[a], rest[a + 1], rest[a + 2], rest[b], rest[b + 1], rest[b + 2], rest[c], rest[c + 1], rest[c + 2], bary)
      if (d >= least) continue
      least = d
      out.bindIds.set([a / 3, b / 3, c / 3], i)
      out.bindWeights.set(bary, i)
    }
    for (let k = 0; k < 3; k++) out.offsets[i + k] = [x, y, z][k] - [0, 1, 2].reduce((sum, c) => sum + out.bindWeights[i + c] * rest[out.bindIds[i + c] * 3 + k], 0)
  }
  return out
}

/** `made` are the shoes, which hide what is in them, `top` the height at rest up to which socks are seen. */
export function bakeSocks(garment: FoundGarment, made: (Made | null | undefined)[], input: ShoesInput, photo: ShoePhoto, around: Surroundings, plan: ShoePlan, top: number, leather: number[]): ScanGarment | null {
  const { fit, rig } = input
  const { front, side, back } = plan.opening
  const high = Math.min(0.2, top + ON)
  const tall = { ...plan, opening: { front: high, side: high, back: high } }
  const tubes = made.map((m, n) => m && { last: m.last, sheets: [tubeOf(lastOf(rig, tall, m.last.form), tall, SIDES[n], input, Math.min(front, side, back) - INSIDE)] })
  const some = tubes.find((t) => t)
  if (!some) return null
  const slot: Slot = { ...layout(some.sheets).upper, y: GAP }
  const panels = tubes.map((t, n) => (t && fit.feet[SIDES[n]] ? panelOf(t.sheets[0] as Built & { id: 'upper' }, slot) : null))
  const seen = panels.filter((p): p is Panel => p !== null)
  const hiding = made.flatMap((m, n) => (m && fit.feet[SIDES[n]] ? m.sheets.filter((s) => s.id === 'upper').map((s) => panelOf(s as Built & { id: 'upper' }, slot)) : []))
  shootPanels([...seen, ...hiding], photo, { ...around, sock: undefined, cuff: undefined, shaft: undefined, skin: null, floor: [], top: Infinity }, false)
  for (const panel of seen) withoutLeather(panel, leather)
  if (seen.every(({ weight }) => weight.reduce((sum, w) => sum + (w > 0.5 ? 1 : 0), 0) < LEAST * weight.length)) return null
  const heights = tubes.map((t) => t && heightsIn(t.sheets[0], slot))
  const lowest = heights.reduce((least, h) => (h ? h.reduce((a, b) => Math.min(a, b), least) : least), Infinity)
  const rows = Math.max(8, Math.ceil((high + 0.01 - lowest) / STEP))
  const pictures = completePair(
    panels.map((p, n) => p && levelled(p, heights[n] as Float32Array, high + 0.01, rows)),
    middleOf(seen) ?? leather,
    goOn,
  )

  const height = slot.y + slot.height + GAP
  const color = rgba(WIDE * 2, height)
  const normal = rgba(WIDE, height >> 1)
  const extra = rgba(WIDE, height >> 1)
  for (let i = 0; i < normal.data.length; i += 4) {
    normal.data.set([128, 128, 255, 255], i)
    extra.data.set([0, 225, 255, 255], i)
  }
  for (let i = 3; i < color.data.length; i += 4) color.data[i] = 255
  tubes.forEach((t, n) => {
    if (!t) return
    const own = new Float32Array(slot.width * slot.height * 3)
    heights[n]?.forEach((y, i) => {
      const at = clamp((high + 0.01 - y) / STEP, 0, rows - 1.001)
      const j = Math.floor(at) * slot.width + (i % slot.width)
      for (let k = 0; k < 3; k++) own[i * 3 + k] = lerp(pictures[n].color[j * 3 + k], pictures[n].color[(j + slot.width) * 3 + k], at % 1)
    })
    paste(color, n * WIDE, slot, (i, out) => copy(own, i, out, 1))
    relief(normal, n * WIDE, slot, own, slot.width)
  })
  const slots = { lining: slot, upper: slot, wall: slot, block: slot, ground: slot } satisfies Record<Id, Slot>
  bleed(color, slots)
  const parts = tubes.flatMap((m, n) => (m ? [{ m, side: SIDES[n], x: n * WIDE }] : []))
  return { ...onSkin(joinParts(garment, parts, slots, input, height), input), id: 'photo:socks', slot: 'socks', layer: 0, label: 'Socks from the photo', roughness: 0.85, maps: { color, normal, extra, light: evenLight(WIDE * 2, height) } }
}
