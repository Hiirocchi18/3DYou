/**
 * Socks above low shoes, laid out around the ankle where the fitted shoes say that it is. A sock is a whole tube from inside
 * the shoe to some way up below the trousers, and its pattern goes on around the leg where the photo does not show it.
 */
import type { ScanGarment } from '@/avatar/types'
import { SIDES } from '@/body/skeleton'
import { gaussianBlur, rgba, type Plane } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { closestOnTriangle, skinPositions, vertexNormals } from '@/core/mesh'
import type { FoundGarment } from '@/fit/garments'
import { facesOf, shapeShoe, type ShoePlan } from '@/fit/shoe'
import { lastOf, shoeSkin, toRest, type Last } from '@/fit/shoePose'
import type { ShoesInput } from './shoe'
import { evenLight } from './shoeLight'
import { bleed, closeSeam, copy, GAP, heightsIn, joinParts, layout, panelOf, paste, relief, WIDE, type Built, type Id, type Made, type Slot } from './shoeSheet'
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

/** How far from the trousers a colour must be, in hue and in lightness, both as logs, to be sock, and over which distance in metres that counts. */
const STRANGE = [0.55, 1.1] as const
const AROUND = 0.006

/** Networks take the upper half of a sock for trousers, however bright it is. What has another colour than they do is given back to it. */
function giveBack(photo: ShoePhoto, cloth: Plane, depth: number): { share: Plane; cloth: Plane } {
  const { shot, share, crop } = photo
  const [left, up] = shot.toPhoto(0, 0)
  const scale = 1 / (shot.toPhoto(1, 0)[0] - left)
  const cell = (2 * crop.half) / share.width
  const colors: ([number, number, number] | null)[] = []
  const rgb = [0, 0, 0]
  for (let i = 0; i < share.data.length; i++) {
    const x = (crop.cx - crop.half + ((i % share.width) + 0.5) * cell - left) * scale
    const y = (crop.cy - crop.half + (Math.floor(i / share.width) + 0.5) * cell - up) * scale
    if (cloth.data[i] < 0.05 || x < 0 || y < 0 || x >= shot.image.width || y >= shot.image.height) colors.push(null)
    else {
      shot.color(x, y, rgb)
      const [r, g, b] = rgb.map((v) => Math.log(v + EPS))
      colors.push([r - g, b - g, g])
    }
  }
  const sure = colors.filter((c, i): c is [number, number, number] => c !== null && cloth.data[i] > 0.95)
  if (sure.length < 30) return { share, cloth }
  const usual = [0, 1, 2].map((k) => sure.map((c) => c[k]).sort((a, b) => a - b)[sure.length >> 1])
  const strange = colors.map((c) => (c && Math.hypot(c[0] - usual[0], c[1] - usual[1]) / STRANGE[0] + Math.abs(c[2] - usual[2]) / STRANGE[1] > 1 ? 1 : 0))
  // dark threads in between are sock as well
  const near = gaussianBlur({ ...share, data: Float32Array.from(strange) }, Math.max(1, (AROUND * shot.camera.focal) / depth / scale / cell)).data
  const back = near.map((v) => smoothstep(0.2, 0.4, v))
  return { share: { ...share, data: share.data.map((v, i) => Math.max(v, back[i] * Math.min(1, v + cloth.data[i]))) }, cloth: { ...cloth, data: cloth.data.map((v, i) => v * (1 - back[i])) } }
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
  for (let i = 0; i < weight.length; i++) weight[i] *= 1 - smoothstep(0.65, 0.85, much[i] / Math.max(0.05, some[i]))
}

/** Least size of a piece of a pattern that goes on around the leg, as a share of the way around it. */
const LEAST_PIECE = 0.03

interface Piece {
  x: number
  y: number
  width: number
  height: number
}

/** The largest upright rectangle in which everything is known. */
function wholePiece(weight: Float32Array, w: number, h: number): Piece | null {
  const tall = new Int32Array(w + 1)
  let best: Piece | null = null
  for (let y = 0; y < h; y++) {
    const open: number[] = []
    for (let x = 0; x <= w; x++) {
      tall[x] = x < w && weight[y * w + x] > 0.5 ? tall[x] + 1 : 0
      while (open.length && tall[open[open.length - 1]] >= tall[x]) {
        const height = tall[open.pop() as number]
        const from = open.length ? open[open.length - 1] + 1 : 0
        if (height * (x - from) > (best ? best.width * best.height : 0)) best = { x: from, y: y - height + 1, width: x - from, height }
      }
      open.push(x)
    }
  }
  return best
}

/** The step after which a piece is most like itself, so that copies of it join in the pattern. */
function stepOf(color: Float32Array, w: number, { x, y, width, height }: Piece, across: boolean): number {
  const long = across ? width : height
  const [least, most] = [Math.max(1, Math.floor(0.5 * long)), Math.max(1, Math.floor(0.85 * long))]
  let [best, cost] = [long, Infinity]
  for (let step = most; step >= least; step--) {
    let [sum, count] = [0, 0]
    for (let b = 0; b < height - (across ? 0 : step); b += 2)
      for (let a = 0; a < width - (across ? step : 0); a += 2) {
        const [i, j] = [(y + b) * w + x + a, (y + b + (across ? 0 : step)) * w + x + a + (across ? step : 0)]
        for (let k = 0; k < 3; k++) sum += Math.abs(Math.log(color[i * 3 + k] + 4 * EPS) - Math.log(color[j * 3 + k] + 4 * EPS))
        count++
      }
    if (sum / count < cost - 1e-6) [best, cost] = [step, sum / count]
  }
  return best
}

/**
 * How far each copy goes to the side of the one above it. Checks and stripes along the leg fit without. Bricks and spots of many
 * colours do not come again after so short a step, and copies right below each other would make columns of them.
 */
function asideOf(color: Float32Array, w: number, { x, y, width, height }: Piece, down: number): number {
  const aside = Math.round(0.38 * width)
  let [right, shifted] = [0, 0]
  for (let b = 0; b < height - down; b += 2)
    for (let a = 0; a < width - aside; a += 2)
      for (let k = 0; k < 3; k++) {
        const [here, below] = [((y + b) * w + x + a) * 3 + k, ((y + b + down) * w + x + a) * 3 + k]
        const own = Math.log(color[here] + 4 * EPS)
        right += Math.abs(own - Math.log(color[below] + 4 * EPS))
        shifted += Math.abs(own - Math.log(color[below + aside * 3] + 4 * EPS))
      }
  return right > 0.6 * shifted ? aside : 0
}

/** Goes on with a pattern around the leg, by whole pieces of it side by side. A mirror would turn every brick into a butterfly. */
export function goOn({ width: w, height: h, color, weight }: Picture, usual: number[]): void {
  const piece = wholePiece(weight, w, h)
  // a scrap of a pattern repeated is worse than plain cloth
  if (!piece || piece.width < LEAST_PIECE * w || piece.height < LEAST_PIECE * w) {
    for (let i = 0; i < weight.length; i++) if (weight[i] < 0.5) for (let k = 0; k < 3; k++) color[i * 3 + k] = usual[k]
    return
  }
  const [across, down] = [stepOf(color, w, piece, true), stepOf(color, w, piece, false)]
  const aside = asideOf(color, w, piece, down)
  const before = color.slice()
  const turn = (v: number, size: number) => ((v % size) + size) % size
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const share = smoothstep(0.2, 0.8, weight[i])
      if (share > 0.99) continue
      const j = (piece.y + turn(y - piece.y, down)) * w + piece.x + turn(x - piece.x + aside * Math.floor((y - piece.y) / down), across)
      for (let k = 0; k < 3; k++) color[i * 3 + k] = share * before[i * 3 + k] + (1 - share) * before[j * 3 + k]
    }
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
  const own = giveBack(photo, around.cloth, -some.sheets[0].posed[2])
  shootPanels([...seen, ...hiding], { ...photo, share: own.share }, { ...around, cloth: own.cloth, sock: undefined, cuff: undefined, shaft: undefined, skin: null, ground: null, floor: [], top: Infinity }, false)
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
    const sheet = new Float32Array(slot.width * slot.height * 3)
    heights[n]?.forEach((y, i) => {
      const at = clamp((high + 0.01 - y) / STEP, 0, rows - 1.001)
      const j = Math.floor(at) * slot.width + (i % slot.width)
      for (let k = 0; k < 3; k++) sheet[i * 3 + k] = lerp(pictures[n].color[j * 3 + k], pictures[n].color[(j + slot.width) * 3 + k], at % 1)
    })
    paste(color, n * WIDE, slot, (i, out) => copy(sheet, i, out, 1))
    relief(normal, extra, n * WIDE, slot, sheet, slot.width)
  })
  const slots = { lining: slot, upper: slot, wall: slot, block: slot, ground: slot } satisfies Record<Id, Slot>
  bleed(color, slots)
  const parts = tubes.flatMap((m, n) => (m ? [{ m, side: SIDES[n], x: n * WIDE }] : []))
  return { ...onSkin(joinParts(garment, parts, slots, input, height), input), id: 'photo:socks', slot: 'socks', layer: 0, label: 'Socks from the photo', roughness: 0.85, maps: { color, normal, extra, light: evenLight(WIDE * 2, height) } }
}
