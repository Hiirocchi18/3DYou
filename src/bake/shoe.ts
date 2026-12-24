/**
 * The shoes of the person as one garment: built from the measures that were found with the feet, bound to the foot like
 * every other garment, with the photo on them.
 */
import type { ScanGarment } from '@/avatar/types'
import { BONE, SIDES, type Rig, type Side } from '@/body/skeleton'
import { gaussianBlur, luminance, rgba, type Plane, type Rgba } from '@/core/image'
import { lerp, smoothstep } from '@/core/linalg'
import { normalizeAll, skinPositions, vertexNormals } from '@/core/mesh'
import { cross, dot, sub, type Vec3 } from '@/core/vec'
import { formsOf, type FeetFit } from '@/fit/feet'
import type { FoundGarment } from '@/fit/garments'
import { closing, facesOf, shapeShoe, type FootForm, type Sheet } from '@/fit/shoe'
import { intoShoe, lastOf, shoeSkin, toRest, type Last } from '@/fit/shoePose'
import { readCollar, SHAFT, type Collar } from './shoeCollar'
import { findSeam } from './shoeSeam'
import { shoeShare } from './shoeShare'
import { drawLight, evenLight, takeLight } from './shoeLight'
import { completePair, middleOf, shootPanels, strapsOf, type Panel, type ShoePhoto, type Surroundings } from './shoeSkin'
import { cutStraps, sideOf } from './shoeStraps'
import { shaftFrom } from './shoeShaft'
import { footIn, goUnder, makeRoom, moveAlong, wrap } from './shoeWrap'
import { CLOTH, OTHER, SKIN } from './shot'
import { EPS, toByte } from './texels'

export interface ShoesInput {
  fit: FeetFit
  rig: Rig
  /** Skin matrices of the photo pose, and the resting body. */
  matrices: ArrayLike<number>
  rest: Float32Array
  model: Parameters<typeof formsOf>[0] & { skinWeights: ArrayLike<number> }
  skinVertices: number
  /** The skin in the photo with its triangles. */
  points: Float32Array
  triangles: ArrayLike<number>
}

const FINE = { columns: 128, upper: 44 }
/** Size of a texel in metres, and the width of the picture of one shoe. */
const TEXEL = 0.0007
const WIDE = 896
const GAP = 6
const LINING = 40
/** Rows of the lining: height below the edge of the collar in rows of the upper, and distance from it. It ends turned over on itself, so that no edge stays open. */
const INNER = [[0, 0.0012], [0, 0.0026], [1, 0.0032], [3, 0.0033], [6, 0.0033], [10, 0.0033], [12, 0.0033], [10, 0.0033]]
/** Below a shaft nobody looks into the boot, and a deep lining would come through the leather in the hollow of the ankle. */
const SHALLOW = 2

type Id = Sheet['id']
interface Slot {
  x: number
  y: number
  width: number
  height: number
}

/** Shoes, and how high they and any socks reach. */
export function bakeShoes(garment: FoundGarment, all: FoundGarment[], { fit, rig, matrices, rest, model, skinVertices, points, triangles }: ShoesInput, seen: Omit<ShoePhoto, 'legs'>): { shoes: ScanGarment; collar: Collar } | null {
  const forms = formsOf(model, rest, rig, skinVertices)
  const others = all.filter((g) => g !== garment)
  const legs = { points, triangles: legsOf(rest, triangles) }
  const read = (share: Plane) => {
    const photo: ShoePhoto = { ...seen, legs, share }
    const around = lookAround(photo, others)
    return { photo, around, collar: readCollar(fit, rig, matrices, photo, around) }
  }
  // between straps there is skin, however little the networks are sure of it
  const first = read(seen.share)
  const { photo, around, collar } = first.collar.open ? first : read(shoeShare(seen, legs, fit, rig, matrices, others.map((g) => g.share)))
  around.sock = collar.sock
  around.cuff = collar.cuff
  around.shaft = collar.shaft
  if (collar.hidden && !collar.open && collar.top < collar.opening.front) around.top = collar.top - 0.006
  const plan = { ...fit.plan, opening: collar.opening, seam: findSeam(fit, rig, matrices, photo) }
  const made = SIDES.map((side) => {
    const form = fit.feet[side]?.form ?? forms[side]
    return form && shoeOf(side, form, lastOf(rig, plan, form), plan, matrices, { rest, triangles, model, skinVertices }, collar)
  })
  const some = made.find((m) => m)
  if (!some) return null
  const slots = layout(some.sheets)
  const panels = made.map((m, i) => (m && fit.feet[SIDES[i]] ? m.sheets.flatMap((s) => (s.id === 'upper' || s.id === 'wall' || s.id === 'block' ? [panelOf(s as Built & { id: Panel['id'] }, slots[s.id])] : [])) : []))
  shootPanels(panels.flat(), photo, around, collar.open)

  const pick = (id: Id) => panels.map((list) => list.find((p) => p.id === id) ?? null)
  const covers = collar.open ? strapped(pick('upper'), some.sheets[0], slots.upper) : null
  if (covers) for (const p of pick('upper')) p?.weight.forEach((w, i) => (p.weight[i] = Math.max(w, covers[i] > 0.9 ? p.told[i] * smoothstep(0.2, 0.6, p.cover[i]) : 0)))
  const glows = { upper: takeLight(pick('upper')), wall: takeLight(pick('wall')), block: takeLight(pick('block')) }
  const known = middleOf(panels.flat()) ?? [0.1, 0.1, 0.1]
  const uppers = completePair(pick('upper'), known)
  const walls = completePair(pick('wall'), (middleOf(uppers) ?? known).map((v) => 0.5 * v))
  const blocks = pick('block').some((p) => p) ? completePair(pick('block'), middleOf(walls) ?? known) : null
  const leather = middleOf(uppers) ?? known
  const rubber = middleOf(walls) ?? leather

  const height = Math.max(...Object.values(slots).map((s) => s.y + s.height)) + GAP
  const color = rgba(WIDE * 2, height)
  const normal = rgba(WIDE, height >> 1)
  const light = evenLight(WIDE * 2, height)
  const extra = rgba(WIDE, height >> 1)
  for (let i = 0; i < normal.data.length; i += 4) {
    normal.data.set([128, 128, 255, 255], i)
    extra.data.set([0, 158, 255, 255], i)
  }
  for (let i = 3; i < color.data.length; i += 4) color.data[i] = 255
  made.forEach((m, side) => {
    if (!m) return
    const x = side * WIDE
    paste(color, x, slots.upper, (i, out) => copy(uppers[side].color, i, out, covers ? covers[i] : 1))
    paste(color, x, slots.wall, (i, out) => copy(walls[side].color, i, out, 1))
    if (blocks) paste(color, x, slots.block, (i, out) => copy(blocks[side].color, i, out, 1))
    for (const id of ['upper', 'wall', 'block'] as const) {
      const glow = glows[id][side]
      if (glow) drawLight(light, glow, slots[id], x + slots[id].x, slots[id].y)
    }
    // soles are dark, those of white shoes less so
    paste(color, x, slots.ground, (_, out) => copy(rubber.map((v, k) => 0.35 * v + [0.02, 0.018, 0.016][k]), 0, out, 1))
    // one calm colour, that of the leather in the shade, unless a shaft lies over it
    const mean = luminance(leather[0], leather[1], leather[2])
    const covered = collar.top > SHAFT
    const calm = leather.map((v) => (collar.open ? 0.9 * v : 0.6 * lerp(v, mean, 0.4) + 0.01))
    paste(color, x, slots.lining, (i, out) => copy(leather.map((v, k) => lerp(v, calm[k], collar.open ? 1 : covered ? 0 : smoothstep(0.1, 0.4, Math.floor(i / slots.lining.width) / slots.lining.height))), 0, out, 1))
    relief(normal, x, slots.upper, uppers[side].color, uppers[side].width)
    shade(extra, x, slots.lining, (r) => (collar.open ? 0.8 : covered ? 1 : 1 - 0.75 * smoothstep(0.1, 0.9, r)))
    shade(extra, x, slots.ground, () => 0.7)
  })
  bleed(color, slots)

  const parts = made.flatMap((m, side) => (m ? [{ m, side: SIDES[side], x: side * WIDE }] : []))
  const shoes = joinParts(garment, parts, slots, { rest, model, skinVertices }, height)
  return { shoes: { ...shoes, maps: { color, normal, extra, light } }, collar }
}

/** Triangles of the legs above the ankles. */
function legsOf(rest: Float32Array, triangles: ArrayLike<number>): number[] {
  const out: number[] = []
  const high = (v: number) => rest[v * 3 + 1] > 0.12 && rest[v * 3 + 1] < 0.7
  for (let t = 0; t < triangles.length; t += 3) if (high(triangles[t]) && high(triangles[t + 1]) && high(triangles[t + 2])) out.push(triangles[t], triangles[t + 1], triangles[t + 2])
  return out
}

const STRAP = 0.017
/** The strap around the ankle goes all the way around, also where trousers or the other leg hid it. */
function ankleStrap(cover: Float32Array, { rest, columns, rows }: Built, { width, height }: Slot): Float32Array {
  const near = new Float32Array(cover.length)
  let [sum, total] = [0, 0]
  for (let i = 0; i < cover.length; i++) {
    const u = ((i % width) / (width - 1)) * columns
    const c = Math.min(columns - 1, Math.floor(u))
    const at = (1 - Math.floor(i / width) / height) * rows
    const row = Math.min(rows - 1, Math.floor(at))
    const y = (r: number) => lerp(rest[(r * (columns + 1) + c) * 3 + 1], rest[(r * (columns + 1) + c + 1) * 3 + 1], u - c)
    near[i] = 1 - smoothstep(STRAP - 0.002, STRAP + 0.002, y(rows) - lerp(y(row), y(row + 1), at - row))
    total += near[i]
    sum += near[i] * cover[i]
  }
  return sum < 0.4 * total ? cover : cover.map((v, i) => Math.max(v, near[i]))
}

/** The straps of the two shoes never lie alike to the millimetre, so thin ones blur in their mean: the shoe that tells more alone wins. */
function strapped(pair: (Panel | null)[], upper: Built, slot: Slot): Float32Array {
  const { width, height } = slot
  const side = sideOf(upper.shape, upper.columns, upper.rows, width, height)
  const views = [pair, ...pair.flatMap((p) => (p && pair.every((q) => q) ? [[p]] : []))].map((some) => cutStraps({ width, height, ...strapsOf(some), side }))
  const most = Math.max(0, ...views.map((v) => v?.wanted ?? 0))
  const best = views.reduce((a, b) => (b && b.wanted > 0.6 * most && b.explained > (a?.explained ?? 0) ? b : a), null)
  return best?.cover ?? straps(ankleStrap(strapsOf(pair).cover, upper, slot), width, height)
}

/** Straps have even edges, and are never small scraps. */
function straps(cover: Float32Array, width: number, height: number): Float32Array {
  const data = gaussianBlur({ width, height, data: cover }, 6).data.map((v) => smoothstep(0.42, 0.62, v))
  const group = new Int32Array(data.length).fill(-1)
  const sizes: number[] = []
  for (let from = 0; from < data.length; from++) {
    if (data[from] < 0.5 || group[from] >= 0) continue
    const id = sizes.length
    const list = [from]
    group[from] = id
    for (const i of list) {
      const x = i % width
      for (const j of [i - x + ((x + 1) % width), i - x + ((x + width - 1) % width), i - width, i + width]) {
        if (j < 0 || j >= data.length || group[j] >= 0 || data[j] < 0.5) continue
        group[j] = id
        list.push(j)
      }
    }
    sizes.push(list.length)
  }
  for (let i = 0; i < data.length; i++) if (group[i] >= 0 && sizes[group[i]] < 0.05 * data.length) data[i] = 0
  return data
}

/** A sheet of one shoe at rest and in the photo. */
interface Built {
  id: Id
  columns: number
  rows: number
  /** In the frame of the shoe, at rest, and in the photo. */
  points: Float32Array
  /** The same before it touched the foot: straps are straight on it. */
  shape: Float32Array
  rest: Float32Array
  posed: Float32Array
  normals: Float32Array
  faces: number[]
  bones: Uint16Array
  weights: Float32Array
}
interface Made {
  last: Last
  sheets: Built[]
}

function shoeOf(side: Side, form: FootForm, last: Last, plan: FeetFit['plan'], matrices: ArrayLike<number>, body: Pick<ShoesInput, 'rest' | 'triangles' | 'model' | 'skinVertices'>, { open, top }: Pick<Collar, 'open' | 'top'>): Made {
  const { sheets } = shapeShoe(plan, form, FINE)
  const [upper] = sheets
  const shape = upper.points.slice()
  const usual = shoeSkin(last, upper.points)
  const foot = footIn(last, body.rest, body.triangles, body.model, body.skinVertices, usual.bones)
  if (open) wrap(upper.points, upper.columns, upper.rows, foot)
  else {
    makeRoom(upper.points, upper.columns, upper.rows, foot, plan.opening.back > 0.12 && top <= SHAFT)
    if (top > SHAFT) goUnder(upper.points, upper.columns, foot, shaftFrom(plan.opening) + last.stand.foot(last.stand.ankle)[1] - last.stand.ankle[1])
  }
  const along = moveAlong(upper.points, upper.columns, upper.rows, usual.weights, foot)
  const deepest = top > SHAFT ? SHALLOW : Infinity
  sheets.push(open ? insoleOf(upper) : liningOf(upper, deepest))
  /** The lining moves with the rows of the upper that it lies in. */
  const inside = (i: number) => {
    const [r, W] = [Math.floor(i / 4 / (upper.columns + 1)), upper.columns + 1]
    return along[((upper.rows - (r ? Math.min(deepest, INNER[r - 1][0]) : 0)) * W + (Math.floor(i / 4) % W)) * 4 + (i % 4)]
  }
  return {
    last,
    sheets: sheets.map(({ id, columns, rows, points }) => {
      const faces = facesOf({ columns, rows }, 0, (id === 'upper' || id === 'lining') === (side === 'l'))
      const skin = shoeSkin(last, points)
      const { bones } = skin
      const weights = id === 'upper' ? along : id === 'lining' && !open ? skin.weights.map((_, i) => inside(i)) : skin.weights
      const rest = toRest(last, points, { bones, weights })
      const posed = skinPositions(rest, bones, weights, matrices)
      const normals = vertexNormals(posed, faces)
      if (id !== 'block') closeSeam(normals, columns, rows)
      return { id, columns, rows, points, shape: id === 'upper' ? shape : points, rest, posed, normals, faces, bones, weights }
    }),
  }
}

/** Both ends of a sheet that runs around the shoe meet at the heel. */
function closeSeam(normals: Float32Array, columns: number, rows: number): void {
  for (let r = 0; r <= rows; r++)
    for (let k = 0; k < 3; k++) {
      const [a, b] = [(r * (columns + 1)) * 3 + k, (r * (columns + 1) + columns) * 3 + k]
      normals[a] = normals[b] = normals[a] + normals[b]
    }
  normalizeAll(normals)
}

/** What the foot stands on. Between straps one looks at it. */
function insoleOf({ columns, points }: Sheet): Sheet {
  const half = columns >> 1
  const middle = (t: number): Vec3 => {
    const a = Math.round(t * half)
    const b = columns - a
    return [0, 1, 2].map((k) => (points[a * 3 + k] + points[b * 3 + k]) / 2) as Vec3
  }
  const height = (z: number) => {
    let a = 0
    while (a < half - 1 && points[(a + 1) * 3 + 2] < z) a++
    const [from, to] = [points[a * 3 + 2], points[(a + 1) * 3 + 2]]
    return lerp(points[a * 3 + 1], points[(a + 1) * 3 + 1], Math.min(1, Math.max(0, (z - from) / Math.max(1e-6, to - from))))
  }
  return { id: 'lining', columns, rows: 3, points: closing(points, columns, 3, middle, height) }
}

/** The inside of the collar, turned over the edge of the upper. */
function liningOf({ columns, rows, points }: Sheet, deepest: number): Sheet {
  const normals = vertexNormals(points, facesOf({ columns, rows }, 0, true))
  closeSeam(normals, columns, rows)
  const W = columns + 1
  const out = new Float32Array((INNER.length + 1) * W * 3)
  out.set(points.subarray(rows * W * 3, (rows + 1) * W * 3))
  INNER.forEach(([down, deep], r) => {
    for (let c = 0; c < W; c++) {
      const from = ((rows - Math.min(deepest, down)) * W + c) * 3
      for (let k = 0; k < 3; k++) out[((r + 1) * W + c) * 3 + k] = points[from + k] - normals[from + k] * deep + (k === 1 && r === 0 ? 0.0012 : 0)
    }
  })
  return { id: 'lining', columns, rows: INNER.length, points: out }
}

/** Places of the sheets in the picture of one shoe. */
function layout(sheets: Built[]): Record<Id, Slot> {
  const upper = sheets.find((s) => s.id === 'upper') as Built
  const block = sheets.find((s) => s.id === 'block')
  // mean length of a column of the upper
  let far = 0
  const W = upper.columns + 1
  for (let c = 0; c < W; c += 8) for (let r = 0; r < upper.rows; r++) far += Math.hypot(...[0, 1, 2].map((k) => upper.rest[((r + 1) * W + c) * 3 + k] - upper.rest[(r * W + c) * 3 + k])) / Math.ceil(W / 8)
  const tall = Math.min(640, Math.round((1.25 * far) / TEXEL))
  const full = WIDE - 2 * GAP
  let y = GAP
  const next = (x: number, width: number, height: number, stay = false): Slot => {
    const slot = { x, y, width, height }
    if (!stay) y += height + GAP
    return slot
  }
  return { lining: next(GAP, full, LINING), upper: next(GAP, full, tall), wall: next(GAP, full, 72), block: next(GAP, (full >> 1) - GAP, block ? 140 : 72, true), ground: next(GAP + (full >> 1), full >> 1, block ? 140 : 72) }
}

/** Texture place of a point of a sheet, in texels of its slot. The upper is built upwards, the others downwards. */
const placeIn = (id: Id, columns: number, rows: number, c: number, r: number, { width, height }: Slot): [number, number] => {
  const v = r / rows
  return [0.5 + (c / columns) * (width - 1), 0.5 + (id === 'upper' ? 1 - v : v) * (height - 1)]
}

function panelOf(s: Built & { id: Panel['id'] }, slot: Slot): Panel {
  const places = new Float32Array((s.columns + 1) * (s.rows + 1) * 2)
  for (let r = 0; r <= s.rows; r++) for (let c = 0; c <= s.columns; c++) places.set(placeIn(s.id, s.columns, s.rows, c, r, slot), (r * (s.columns + 1) + c) * 2)
  const count = slot.width * slot.height
  return { id: s.id, width: slot.width, height: slot.height, points: s.posed, normals: s.normals, rest: s.rest, places, triangles: s.faces, color: new Float32Array(count * 3), cover: new Float32Array(count), weight: new Float32Array(count), told: new Float32Array(count) }
}

/** Middle colour of all skin in the photo. */
function skinOf(shot: ShoePhoto['shot']): number[] | null {
  const kinds = new Float32Array(4)
  const rgb = [0, 0, 0]
  const lists: number[][] = [[], [], []]
  const step = Math.max(2, shot.image.height / 400)
  for (let y = step; y < shot.image.height - step; y += step)
    for (let x = step; x < shot.image.width - step; x += step) {
      if (shot.material(x, y, kinds) < 0.9 || kinds[SKIN] < 0.9) continue
      shot.color(x, y, rgb)
      rgb.forEach((v, k) => lists[k].push(v))
    }
  return lists[0].length < 20 ? null : lists.map((l) => l.sort((a, b) => a - b)[l.length >> 1])
}

/** Looks at the shoes and at what is around them. */
function lookAround(photo: ShoePhoto, others: FoundGarment[]): Surroundings {
  const { shot, share, crop } = photo
  const { width, height } = share
  const most = (list: FoundGarment[]): Plane => ({ width, height, data: Float32Array.from(share.data, (_, i) => list.reduce((most, o) => Math.max(most, o.share.data[i]), 0)) })
  const tights = others.filter((g) => g.slot === 'socks')
  const [cloth, over] = [most(others), most(others.filter((g) => g.slot !== 'socks'))]
  const kinds = new Float32Array(4)
  const rgb = [0, 0, 0]
  const lists: number[][][] = [0, 1, 2].map(() => [[], [], []])
  let [x0, y0, x1, y1] = [width, height, 0, 0]
  share.data.forEach((v, i) => {
    if (v < 0.6) return
    x0 = Math.min(x0, i % width)
    x1 = Math.max(x1, i % width)
    y0 = Math.min(y0, (i / width) | 0)
    y1 = Math.max(y1, (i / width) | 0)
  })
  const [ox, oy] = shot.toPhoto(0, 0)
  const scale = shot.toPhoto(1, 0)[0] - ox
  const k = (2 * crop.half) / width
  const margin = 12
  for (let v = Math.max(0, y0 - margin); v <= Math.min(height - 1, y1 + margin); v++)
    for (let u = Math.max(0, x0 - margin); u <= Math.min(width - 1, x1 + margin); u++) {
      const [x, y] = [((u + 0.5) * k + crop.cx - crop.half - ox) / scale, ((v + 0.5) * k + crop.cy - crop.half - oy) / scale]
      if (x < 1 || y < 1 || x > shot.image.width - 2 || y > shot.image.height - 2) continue
      const inside = shot.material(x, y, kinds)
      const total = kinds[SKIN] + kinds[OTHER] + kinds[CLOTH]
      const of = inside > 0.9 && share.data[v * width + u] > 0.9 && kinds[SKIN] < 0.1 && cloth.data[v * width + u] < 0.1 ? 0 : inside > 0.9 && kinds[SKIN] > 0.85 ? 1 : total < 0.1 ? 2 : -1
      if (of < 0) continue
      shot.color(x, y, rgb)
      rgb.forEach((c, n) => lists[of][n].push(c))
    }
  const hues = (l: number[][]) => l[0].map((v, i) => [Math.log((v + EPS) / (l[1][i] + EPS)), Math.log((l[2][i] + EPS) / (l[1][i] + EPS))])
  const [own, below] = [hues(lists[0]), hues(lists[2])]
  const [shoe, skin, ground] = lists.map((l) => (l[0].length < 20 ? null : l.map((values) => values.sort((a, b) => a - b)[values.length >> 1])))
  return { floor: own.length < 20 ? [] : floorOf(own, below), top: Infinity, shoe: shoe ?? [0.1, 0.1, 0.1], skin: shoe && (skin ?? skinOf(shot)), ground: shoe && ground, cloth, over, tights: tights.length ? most(tights) : null, soft: gaussianBlur(share, Math.max(1, width / 256)) }
}

/** The usual hues of a colourful ground, without those that some of the shoe has too. */
function floorOf(own: number[][], ground: number[][]): number[][] {
  const count = new Map<string, number>()
  const cell = ([a, b]: number[]) => `${Math.round(a * 4)} ${Math.round(b * 4)}`
  for (const hue of ground) count.set(cell(hue), (count.get(cell(hue)) ?? 0) + 1)
  return [...count]
    .filter(([, n]) => n > 0.04 * ground.length)
    .map(([key]) => key.split(' ').map((v) => +v / 4))
    .filter(([a, b]) => own.filter((o) => Math.hypot(o[0] - a, o[1] - b) < 0.5).length < 0.03 * own.length)
}

function copy(color: ArrayLike<number>, i: number, out: number[], alpha: number): void {
  for (let k = 0; k < 3; k++) out[k] = toByte(color[i * 3 + k])
  out[3] = Math.round(255 * alpha)
}

function paste(image: Rgba, left: number, { x, y, width, height }: Slot, texel: (i: number, out: number[]) => void): void {
  const out = [0, 0, 0, 255]
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      texel(j * width + i, out)
      image.data.set(out, ((y + j) * image.width + left + x + i) * 4)
    }
}

/** Continues every sheet into the gap around it, for the small sizes of the texture. */
function bleed(image: Rgba, slots: Record<Id, Slot>): void {
  const { width: W, height: H, data } = image
  const word = new Uint32Array(data.buffer, data.byteOffset, W * H)
  for (const left of [0, WIDE])
    for (const { x, y, width, height } of Object.values(slots)) {
      for (let j = y; j < y + height; j++)
        for (let d = 1; d <= GAP / 2; d++) {
          word[j * W + left + x - d] = word[j * W + left + x]
          word[j * W + left + x + width - 1 + d] = word[j * W + left + x + width - 1]
        }
      for (let d = 1; d <= GAP / 2; d++) {
        word.copyWithin((y - d) * W + left + x, y * W + left + x, y * W + left + x + width)
        word.copyWithin((y + height - 1 + d) * W + left + x, (y + height - 1) * W + left + x, (y + height - 1) * W + left + x + width)
      }
    }
}

/** Laces, seams and holes stand out a little: small differences in lightness become small differences in height. */
function relief(normal: Rgba, left: number, slot: Slot, color: Float32Array, wide: number): void {
  const [w, h] = [slot.width >> 1, slot.height >> 1]
  const light = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * 2 * wide + x * 2) * 3
      light[y * w + x] = Math.log(luminance(color[i], color[i + 1], color[i + 2]) + 4 * EPS)
    }
  const fine = gaussianBlur({ width: w, height: h, data: light }, 0.8).data
  const calm = gaussianBlur({ width: w, height: h, data: light }, 5).data
  const at = (x: number, y: number) => {
    const i = Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))
    return 0.0005 * Math.tanh(1.2 * (fine[i] - calm[i]))
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const n: Vec3 = [-(at(x + 1, y) - at(x - 1, y)) / (4 * TEXEL), (at(x, y + 1) - at(x, y - 1)) / (4 * TEXEL), 1]
      const l = Math.hypot(...n)
      normal.data.set([...n.map((v) => Math.round(127.5 + (127.5 * v) / l)), 255], ((y + (slot.y >> 1)) * normal.width + (left >> 1) + (slot.x >> 1) + x) * 4)
    }
}

/** Darkens a sheet from its first row on. */
function shade(extra: Rgba, left: number, slot: Slot, at: (row: number) => number): void {
  for (let y = 0; y < slot.height >> 1; y++) for (let x = 0; x < slot.width >> 1; x++) extra.data[((y + (slot.y >> 1)) * extra.width + (left >> 1) + (slot.x >> 1) + x) * 4 + 2] = Math.round(255 * at((2 * y) / slot.height))
}

/** Three places of the skin each that carry the shoe: heel and ball, and for shafts a ring around the leg. */
function anchorsOf(last: Last, side: Side, rest: Float32Array, model: ShoesInput['model'], skinVertices: number): [number, number, number][] {
  const mine: number[] = []
  const wanted = new Set(['foot', 'ball', 'calf'].map((name) => BONE[`${name}_${side}`]))
  for (let v = 0; v < skinVertices; v++) if (wanted.has(model.skinBones[v * 4]) && rest[v * 3 + 1] < 0.2) mine.push(v)
  const own = intoShoe(last, Float32Array.from({ length: mine.length * 3 }, (_, i) => rest[mine[(i / 3) | 0] * 3 + (i % 3)]))
  const nearest = (x: number, y: number, z: number) => {
    let [best, least] = [0, Infinity]
    for (let i = 0; i < mine.length; i++) {
      const d = (own[i * 3] - x) ** 2 + (own[i * 3 + 1] - y) ** 2 + (own[i * 3 + 2] - z) ** 2
      if (d < least) [best, least] = [mine[i], d]
    }
    return best
  }
  const { length, ankle } = last.form
  return [
    [nearest(0, 0.02, 0), nearest(0.06, 0.015, 0.68 * length), nearest(-0.06, 0.015, 0.7 * length)],
    [nearest(0.05, 0.1, ankle[2] - 0.02), nearest(-0.05, 0.1, ankle[2] - 0.02), nearest(0, 0.1, ankle[2] + 0.08)],
  ]
}

function joinParts(garment: FoundGarment, parts: { m: Made; side: Side; x: number }[], slots: Record<Id, Slot>, { rest, model, skinVertices }: Pick<ShoesInput, 'rest' | 'model' | 'skinVertices'>, height: number): Omit<ScanGarment, 'maps'> {
  const lists = { bindIds: [] as number[], bindWeights: [] as number[], offsets: [] as number[], uvs: [] as number[], indices: [] as number[], bones: [] as number[], weights: [] as number[] }
  const point = (v: number): Vec3 => [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]]
  for (const { m, side, x: left } of parts) {
    const anchors = anchorsOf(m.last, side, rest, model, skinVertices)
    const frames = anchors.map((ids) => {
      const [a, b, c] = ids.map(point)
      const [e, f] = [sub(b, a), sub(c, a)]
      const n = cross(e, f)
      return { ids, a, e, f, n, area: dot(n, n) }
    })
    for (const s of m.sheets) {
      const first = lists.uvs.length / 2
      const slot = slots[s.id]
      for (let r = 0; r <= s.rows; r++)
        for (let c = 0; c <= s.columns; c++) {
          const i = r * (s.columns + 1) + c
          const p: Vec3 = [s.rest[i * 3], s.rest[i * 3 + 1], s.rest[i * 3 + 2]]
          const { ids, a, e, f, n, area } = frames[p[1] > 0.1 ? 1 : 0]
          const d = sub(p, a)
          const v = dot(cross(d, f), n) / area
          const w = dot(cross(e, d), n) / area
          lists.bindIds.push(...ids)
          lists.bindWeights.push(1 - v - w, v, w)
          for (let k = 0; k < 3; k++) lists.offsets.push(d[k] - v * e[k] - w * f[k])
          const [x, y] = placeIn(s.id, s.columns, s.rows, c, r, slot)
          lists.uvs.push((left + slot.x + x) / (WIDE * 2), 1 - (slot.y + y) / height)
          for (let k = 0; k < 4; k++) {
            lists.bones.push(s.bones[i * 4 + k])
            lists.weights.push(s.weights[i * 4 + k])
          }
        }
      for (const i of s.faces) lists.indices.push(first + i)
    }
  }
  return {
    id: garment.id,
    label: garment.label,
    slot: garment.slot,
    layer: garment.layer,
    bindIds: Uint16Array.from(lists.bindIds),
    bindWeights: Float32Array.from(lists.bindWeights),
    offsets: Float32Array.from(lists.offsets),
    uvs: Float32Array.from(lists.uvs),
    indices: Uint32Array.from(lists.indices),
    bones: Uint16Array.from(lists.bones),
    weights: Float32Array.from(lists.weights),
    roughness: 0.6,
  }
}
