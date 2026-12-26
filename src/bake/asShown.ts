/**
 * In the photo's own light and seen from where it was taken, clothes have to look like the photo. Their own colours are
 * only what this cloth can plausibly be, and at grazing places, beside arms and below straps they are filled in from
 * elsewhere. Whatever is missing then to the colour in the photo belongs to the light at that place.
 */
import { vertexNormals } from '@/core/mesh'
import type { ClothesBake } from './clothes'
import type { Cut } from './cuts'
import { shade } from './light'
import { blur, direction, type Look } from './look'
import { weak } from './relief'
import { pick, type Sample } from './sample'
import { CLOTH, HAIR, OTHER } from './shot'

/** Own colours of a finished texture per cell of one roll, added up, and how many texels that were. */
export interface Tally {
  own: Float32Array
  texels: Float32Array
}

/** The factor (in logs, three per cell) that leads from the garment in the smooth light to the photo, and 1 where that is known. */
export interface Shown {
  light: Float32Array
  sure: Float32Array
}

export const emptyTally = (cells: number): Tally => ({ own: new Float32Array(cells * 3), texels: new Float32Array(cells) })

/** Cloth that turns further away from the camera than this (cosine) is too narrow in the photo to be read. */
const GRAZING = 0.12
/** What lies this much behind the nearest surface is hidden, in metres. */
const SLACK = 0.012
/** Sum of the three linear colours from which on cloth is pale, and the share of it that a shadow leaves at least. */
const PALE = 0.3
const SHADOW = 0.4
/** Share of the garment from which a pixel is all its own, and how much darker or brighter (in logs) others may be. */
const MINE = 0.97
const UNLIKE = 0.6
/** Keeps the noise of black cloth from counting. */
const FLOOR = 0.002

/** Compares a finished garment, as the photo's camera sees it, with the photo. `points` are its shape at rest. */
export function shownLight({ shell, looks, shot, light, crop, garments, pose }: ClothesBake, garment: number, cuts: Cut[], points: Float32Array, tallies: Tally[]): (Shown | null)[] {
  if (!pose || !light) return looks.map(() => null)
  const posed = pose(points)
  const normals = vertexNormals(posed, shell.triangles)
  const { width, height, data } = garments[garment].share
  const scale = width / (2 * crop.half)
  /** Share of the garment at a pixel of the detail image. */
  const shareAt = (x: number, y: number) => {
    const [u, v] = shot.toPhoto(x, y)
    const at = Math.min(height - 1, Math.max(0, Math.floor((v - crop.cy + crop.half) * scale))) * width + Math.min(width - 1, Math.max(0, Math.floor((u - crop.cx + crop.half) * scale)))
    return data[at]
  }
  const at = new Float64Array(3)
  const share = new Float32Array(4)
  const rgb = [0, 0, 0]
  const lit = [0, 0, 0]
  return looks.map((look, part) => {
    const { texels, own } = tallies[part]
    if (!texels.some((n) => n > 0)) return null
    const { columns: W, rows: H, triangle } = look.roll
    const { place, normal } = surfaceOf(look, shell.triangles, posed, normals)
    const sure = new Float32Array(W * H)
    const photo = new Float32Array(W * H * 3)
    const drawn = new Float32Array(W * H * 3)
    for (let i = 0; i < W * H; i++) {
      if (triangle[i] < 0 || !texels[i] || atEnd(triangle, i, W)) continue
      const [px, py, pz] = [place[i * 3], place[i * 3 + 1], place[i * 3 + 2]]
      const n = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]]
      if (-(n[0] * px + n[1] * py + n[2] * pz) / Math.hypot(px, py, pz) < GRAZING) continue
      shot.place(px, py, pz, at)
      if (shot.visible(at[0], at[1], at[2], SLACK) < 0.5 || shot.material(at[0], at[1], share) < 0.6) continue
      if (share[HAIR] > 0.25 || share[CLOTH] + share[OTHER] < 0.6 || shareAt(at[0], at[1]) < 0.6) continue
      lean(look, cuts[part], i, place, n)
      shade(light, n[0], n[1], n[2], lit)
      shot.color(at[0], at[1], rgb)
      // a watch or a pocket that shows where pale cloth was made up is no shadow on it, and a bright road beside a leg no light
      const [seen, made] = [rgb[0] + rgb[1] + rgb[2], (lit[0] * own[i * 3] + lit[1] * own[i * 3 + 1] + lit[2] * own[i * 3 + 2]) / texels[i]]
      const guess = !(look.known[i] && look.label[i] === garment)
      if (guess && ((made > PALE && seen < SHADOW * made) || seen > made / SHADOW + 0.05)) continue
      // at its edge another garment shows through: the hem of a dark coat is no shadow on the tights below it
      const edge = shareAt(at[0], at[1]) < MINE || !look.firm[i] || look.mixed[i]
      if (edge && Math.abs(Math.log((seen + FLOOR) / (made + FLOOR))) > UNLIKE) continue
      sure[i] = 1
      for (let k = 0; k < 3; k++) {
        photo[i * 3 + k] = rgb[k]
        drawn[i * 3 + k] = Math.max(0.02, lit[k]) * (own[i * 3 + k] / texels[i])
      }
    }
    if (!sure.includes(1)) return null
    // threads that do not lie exactly where the photo has them must not show twice
    const amount = blur(sure, W, H, 1)
    const factor = new Float32Array(W * H * 3)
    for (let k = 0; k < 3; k++) {
      const [seen, now] = [photo, drawn].map((m) => blur(sure.map((s, i) => (s ? m[i * 3 + k] : 0)), W, H, 1))
      for (let i = 0; i < W * H; i++) if (sure[i]) factor[i * 3 + k] = Math.log((seen[i] / amount[i] + FLOOR) / (now[i] / amount[i] + FLOOR))
    }
    return { light: factor, sure }
  })
}

/** The ragged ends of a roll: their cells are cut by the mesh and compare a corner of the cloth with a whole piece of the photo. */
const END = 3
export const atEnd = (triangle: Int32Array, i: number, W: number) => (triangle[i - END * W] ?? -1) < 0 || (triangle[i + END * W] ?? -1) < 0

/** Point and normal of every cell of a roll. */
function surfaceOf({ roll: { columns, rows, triangle, b1, b2 } }: Look, T: Uint32Array, points: Float32Array, normals: Float32Array): { place: Float32Array; normal: Float32Array } {
  const place = new Float32Array(columns * rows * 3)
  const normal = new Float32Array(columns * rows * 3)
  for (let i = 0; i < triangle.length; i++) {
    const t = triangle[i]
    if (t < 0) continue
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k] * 3
      const w = k === 0 ? 1 - b1[i] - b2[i] : k === 1 ? b1[i] : b2[i]
      for (let c = 0; c < 3; c++) {
        place[i * 3 + c] += w * points[v + c]
        normal[i * 3 + c] += w * normals[v + c]
      }
    }
    const l = Math.hypot(normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]) || 1
    for (let c = 0; c < 3; c++) normal[i * 3 + c] /= l
  }
  return { place, normal }
}

const got: Sample = { x: 0, y: 0, lit: [1, 1, 1], around: 0, along: 0 }

/** Turns a normal by the folds that the relief map draws there. */
function lean(look: Look, { fill }: Cut, i: number, place: Float32Array, n: number[]): void {
  if (fill.share[i] < 0 || fill.other[i]) return
  const { columns: W, triangle } = look.roll
  let [s, q, weight] = [0, 0, 0]
  for (const second of [0, 1] as const) {
    const share = second ? 1 - fill.share[i] : fill.share[i]
    if (share <= 0 || !pick(look, fill, i, second, 0, 0, got)) continue
    const itself = Math.abs((second ? fill.r2[i] * W + fill.c2[i] : fill.r1[i] * W + fill.c1[i]) - i) < 2
    s += share * (itself ? got.around : weak(got.around))
    q += share * (itself ? got.along : weak(got.along))
    weight += share
  }
  const row = i - (i % W)
  const a = weight ? direction(place, triangle, row + ((i + W - 1) % W), row + ((i + 1) % W), n[0], n[1], n[2]) : null
  if (!a) return
  const b = [a[1] * n[2] - a[2] * n[1], a[2] * n[0] - a[0] * n[2], a[0] * n[1] - a[1] * n[0]]
  const m = n.map((v, k) => v + (s * a[k] + q * b[k]) / weight)
  const l = Math.hypot(m[0], m[1], m[2])
  for (let k = 0; k < 3; k++) n[k] = m[k] / l
}
