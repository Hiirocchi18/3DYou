/**
 * The picture of a shoe. The photo is laid on every sheet of both shoes; what it does not show comes from the same place
 * of the other shoe, then from the opposite side, and only then from the surroundings. Copies never bring a border
 * along: they take on the tone that the seen part has next to them.
 */
import { gaussianBlur, luminance, plane, pullPush, samplePlane, type Plane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import { projectPoints, rasterTriangles, renderDepth } from '@/core/raster'
import type { Crop } from '@/photo/types'
import { shade } from './light'
import { CLOTH, OTHER, SKIN, type Shot } from './shot'
import { EPS } from './texels'

/** One sheet of a shoe in the photo, with its picture. */
export interface Panel {
  id: 'upper' | 'wall' | 'block'
  width: number
  height: number
  /** Points and normals in camera space, texture places in texels. */
  points: Float32Array
  normals: Float32Array
  places: Float32Array
  triangles: ArrayLike<number>
  /** Linear colour, how much of it is leather, and how well it is known. */
  color: Float32Array
  cover: Float32Array
  weight: Float32Array
}

export interface ShoePhoto {
  shot: Shot
  light: ArrayLike<number>
  /** Share of shoe in the view of the body. */
  share: Plane
  crop: Crop
}

/** Middle colours around the shoes, and shares of what lies over or beside them. */
export interface Surroundings {
  shoe: number[]
  skin: number[] | null
  ground: number[] | null
  /** Share of trousers and other clothes, and of shoe within a centimetre or so. */
  cloth: Plane
  soft: Plane
}

export const shareAt = ({ shot, share, crop }: Pick<ShoePhoto, 'shot' | 'share' | 'crop'>, x: number, y: number): number => {
  const [X, Y] = shot.toPhoto(x, y)
  const k = share.width / (2 * crop.half)
  return samplePlane(share, (X - crop.cx + crop.half) * k, (Y - crop.cy + crop.half) * k)
}

/** Lays the photo on all panels at once, because shoes hide each other. */
export function shootPanels(panels: Panel[], photo: ShoePhoto, around: Surroundings, open: boolean): void {
  const { shot, light } = photo
  const { camera } = shot
  const flat = panels.map((p) => projectPoints(camera, p.points))
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const xy of flat)
    for (let i = 0; i < xy.length; i += 3) {
      x0 = Math.min(x0, xy[i])
      x1 = Math.max(x1, xy[i])
      y0 = Math.min(y0, xy[i + 1])
      y1 = Math.max(y1, xy[i + 1])
    }
  x0 = Math.max(0, Math.floor(x0) - 2)
  y0 = Math.max(0, Math.floor(y0) - 2)
  const [w, h] = [Math.min(camera.width, Math.ceil(x1) + 2) - x0, Math.min(camera.height, Math.ceil(y1) + 2) - y0]
  if (w < 4 || h < 4) return
  const all: number[] = []
  const faces: number[] = []
  panels.forEach((p, k) => {
    const first = all.length / 3
    for (let i = 0; i < flat[k].length; i += 3) all.push(flat[k][i] - x0, flat[k][i + 1] - y0, flat[k][i + 2])
    for (let i = 0; i < p.triangles.length; i++) faces.push(first + p.triangles[i])
  })
  const { inverse } = renderDepth(Float32Array.from(all), faces, w, h)
  const at = new Float64Array(3)
  const lit = [0, 0, 0]
  const rgb = [0, 0, 0]
  const kinds = new Float32Array(4)
  for (const panel of panels) {
    const { points: P, normals: N, triangles: T, color, cover, weight } = panel
    rasterTriangles(panel.places, 2, T, panel.width, panel.height, (i, t, b0, b1, b2) => {
      const [a, b, c] = [T[t * 3] * 3, T[t * 3 + 1] * 3, T[t * 3 + 2] * 3]
      const mix = (s: Float32Array, k: number) => b0 * s[a + k] + b1 * s[b + k] + b2 * s[c + k]
      const [px, py, pz] = [mix(P, 0), mix(P, 1), mix(P, 2)]
      let [nx, ny, nz] = [mix(N, 0), mix(N, 1), mix(N, 2)]
      const l = Math.hypot(nx, ny, nz) || 1
      ;[nx, ny, nz] = [nx / l, ny / l, nz / l]
      cover[i] = 1
      const facing = -(nx * px + ny * py + nz * pz) / Math.hypot(px, py, pz)
      if (facing < 0.1) return
      shot.place(px, py, pz, at)
      const [u, v] = [Math.floor(at[0] - x0), Math.floor(at[1] - y0)]
      if (u < 0 || v < 0 || u >= w || v >= h) return
      if (1 / at[2] - 1 / Math.max(1e-6, inverse.data[v * w + u]) > 0.004) return
      const inside = shot.material(at[0], at[1], kinds)
      const shoe = shareAt(photo, at[0], at[1])
      shot.color(at[0], at[1], rgb)
      const upper = panel.id === 'upper'
      const cloth = shareAt({ ...photo, share: around.cloth }, at[0], at[1])
      // skin differs from most leather in colour, and the network is unsure at the edges
      const bare = around.skin ? kinds[SKIN] > 0.1 && likeness(rgb, around.shoe, around.skin) < 0.45 ? 1 : 0 : smoothstep(0.3, 0.6, kinds[SKIN])
      if (upper && open) cover[i] = Math.min(kinds[SKIN] < 0.08 || !around.skin ? 1 : smoothstep(0.3, 0.6, likeness(rgb, around.shoe, around.skin)), 1 - smoothstep(0.3, 0.6, cloth))
      const mine = open && upper ? 1 : (upper ? smoothstep(0.45, 0.85, shoe) : smoothstep(0.4, 0.8, shoe + 0.8 * (kinds[OTHER] + kinds[CLOTH]) * (1 - cloth))) * (1 - bare)
      // ground that was taken for the edge of the shoe
      const stray = around.ground && shareAt({ ...photo, share: around.soft }, at[0], at[1]) < 0.94 && likeness(rgb, around.shoe, around.ground) < 0.4
      const edge = upper ? smoothstep(0.05, 0.09, 1 - places(panel, a, b, c, b0, b1, b2) / panel.height) : 1
      const sure = stray ? 0 : mine * inside * edge * smoothstep(0.15, 0.55, facing)
      if (sure <= 0.01) return
      shade(light, nx, ny, nz, lit)
      const least = 0.3 * luminance(light[0], light[1], light[2])
      for (let k = 0; k < 3; k++) color[i * 3 + k] = rgb[k] / Math.max(lit[k], least, 0.02)
      weight[i] = sure
    })
  }
}

const places = ({ places: p }: Panel, a: number, b: number, c: number, b0: number, b1: number, b2: number) => b0 * p[(a / 3) * 2 + 1] + b1 * p[(b / 3) * 2 + 1] + b2 * p[(c / 3) * 2 + 1]

/** Where a colour lies on the way from another one (0) to that of the shoe (1). Always 1 when these two are alike. */
export function likeness(rgb: ArrayLike<number>, shoe: number[], other: number[]): number {
  let [along, far] = [0, 0]
  for (let k = 0; k < 3; k++) {
    const way = Math.log(shoe[k] + EPS) - Math.log(other[k] + EPS)
    along += way * (Math.log(rgb[k] + EPS) - Math.log(other[k] + EPS))
    far += way * way
  }
  return far < 0.3 ? 1 : along / far
}

type Picture = Pick<Panel, 'width' | 'height' | 'color' | 'cover' | 'weight'>

/** The same sheet seen from the other side of the foot. */
function mirrored({ width: w, height: h, color, cover, weight }: Picture): Picture {
  const out: Picture = { width: w, height: h, color: new Float32Array(color.length), cover: new Float32Array(cover.length), weight: new Float32Array(weight.length) }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [i, j] = [y * w + x, y * w + w - 1 - x]
      for (let k = 0; k < 3; k++) out.color[i * 3 + k] = color[j * 3 + k]
      out.cover[i] = cover[j]
      out.weight[i] = weight[j] * 0.8
    }
  return out
}

/** Coarser grid on which tones are compared. */
const COARSE = 4

/** Fills what a picture does not show from another one, in the tone that the first has at the border. */
function fill(top: Picture, below: Picture): Picture {
  const { width: w, height: h } = top
  const [cw, ch] = [Math.ceil(w / COARSE), Math.ceil(h / COARSE)]
  const step = { width: cw, height: ch, channels: 3, data: new Float32Array(cw * ch * 3) }
  const both = plane(cw, ch)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const o = top.weight[i] * below.weight[i]
      if (o < 0.02) continue
      const j = ((y / COARSE) | 0) * cw + ((x / COARSE) | 0)
      both.data[j] += o
      for (let k = 0; k < 3; k++) step.data[j * 3 + k] += o * (Math.log(top.color[i * 3 + k] + EPS) - Math.log(below.color[i * 3 + k] + EPS))
    }
  let any = false
  for (let j = 0; j < both.data.length; j++) {
    if (!both.data[j]) continue
    any = true
    for (let k = 0; k < 3; k++) step.data[j * 3 + k] = clamp(step.data[j * 3 + k] / both.data[j], -0.8, 0.8)
    both.data[j] = 1
  }
  if (any) pullPush(step, both)
  const out: Picture = { width: w, height: h, color: new Float32Array(w * h * 3), cover: new Float32Array(w * h), weight: new Float32Array(w * h) }
  const steps = [0, 1, 2].map((k) => gaussianBlur({ width: cw, height: ch, data: Float32Array.from({ length: cw * ch }, (_, j) => step.data[j * 3 + k]) }, 2))
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const t = below.weight[i] < 0.01 ? (top.weight[i] > 0 ? 1 : 0) : smoothstep(0.08, 0.6, top.weight[i])
      for (let k = 0; k < 3; k++) {
        const gain = t < 1 && any ? Math.exp(samplePlane(steps[k], (x + 0.5) / COARSE, (y + 0.5) / COARSE)) : 1
        out.color[i * 3 + k] = t * top.color[i * 3 + k] + (1 - t) * below.color[i * 3 + k] * gain
      }
      out.cover[i] = t * top.cover[i] + (1 - t) * below.cover[i]
      out.weight[i] = Math.max(top.weight[i], below.weight[i])
    }
  return out
}

/** Completes the same sheet of both shoes. `usual` is the colour of a sheet that the photo shows nowhere. */
export function completePair(pair: (Panel | null)[], usual: number[]): Picture[] {
  const blank = (like: Panel): Picture => ({ ...like, color: new Float32Array(like.color.length), cover: new Float32Array(like.cover.length).fill(1), weight: new Float32Array(like.weight.length) })
  const some = pair.find((p) => p !== null) as Panel
  const own = pair.map((p): Picture => p ?? blank(some))
  return own.map((mine, side) => {
    const other = own[1 - side]
    let picture = fill(mine, other)
    picture = fill(picture, mirrored(mine))
    picture = fill(picture, mirrored(other))
    const { width, height, color, weight } = picture
    if (!weight.some((w) => w > 0.3)) for (let i = 0; i < weight.length; i++) for (let k = 0; k < 3; k++) color[i * 3 + k] = usual[k]
    else pullPush({ width, height, channels: 3, data: color }, { width, height, data: weight.map((w) => smoothstep(0.05, 0.3, w)) })
    return picture
  })
}

/** Middle colour of what is known of some pictures. */
export function middleOf(pictures: Pick<Picture, 'color' | 'weight'>[], part = 0.5): number[] | null {
  const lists: number[][] = [[], [], []]
  for (const { color, weight } of pictures) for (let i = 0; i < weight.length; i += 7) if (weight[i] > 0.5) for (let k = 0; k < 3; k++) lists[k].push(color[i * 3 + k])
  if (lists[0].length < 20) return null
  return lists.map((list) => list.sort((a, b) => a - b)[Math.floor(list.length * part)])
}
