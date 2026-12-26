/**
 * The picture of a shoe. The photo is laid on every sheet of both shoes; what it does not show comes from the same place
 * of the other shoe, then from the opposite side, and only then from the surroundings. Copies never bring a border
 * along: they take on the tone that the seen part has next to them.
 */
import { gaussianBlur, luminance, plane, pullPush, samplePlane, type Plane } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { projectPoints, rasterTriangles, renderDepth } from '@/core/raster'
import type { Crop } from '@/photo/types'
import { shade } from './light'
import { grainOf, mainOf } from './shoeLight'
import { moveAt, trimOf } from './shoeTrim'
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
  /** Points at rest. */
  rest: Float32Array
  places: Float32Array
  triangles: ArrayLike<number>
  /** Linear colour, how much of it is leather, and how well both are known. */
  color: Float32Array
  cover: Float32Array
  weight: Float32Array
  told: Float32Array
  /** The colour that times the smooth light of the photo is exactly what it shows, also where that light can hardly be right. */
  shown?: Float32Array
  /** What the photo shows there, light and all. */
  seen?: Float32Array
  /** Height at rest up to which a shaft is leather for sure, whatever its colour: zips and buckles are brighter than tights. */
  sure?: number
  /** Corners of the sheet around the foot. */
  columns?: number
  /** The same place where the cuff of trousers lies on it, when there is one. */
  cuff?: Pick<Panel, 'color' | 'weight'>
}

export interface ShoePhoto {
  shot: Shot
  light: ArrayLike<number>
  /** Share of shoe in the view of the body. */
  share: Plane
  crop: Crop
  /** Legs in camera space, which hide the shoe behind them. */
  legs: { points: Float32Array; triangles: ArrayLike<number> }
}

/** Middle colours around the shoes, and shares of what lies over or beside them. */
export interface Surroundings {
  /** Set when a sock of another hue is in the shoe, with the height at which it begins. */
  sock?: { from: number; hue: number[]; limit: number }
  /** Set when trousers of another hue lie on the shoe: the hues of shoe and trousers, and the least mean of the logs of a colour that is trousers. */
  cuff?: { shoe: number[]; cloth: number[]; least: number }
  /** Hues of the ground that the shoe has not. */
  floor: number[][]
  shoe: number[]
  skin: number[] | null
  ground: number[] | null
  /** Share of trousers and other clothes, and of shoe within a centimetre or so. */
  cloth: Plane
  soft: Plane
  /** Share of tights and long socks, which go into shoes and never hang over them, and the same as `cloth` without them. */
  tights: Plane | null
  over: Plane
  /** Height at rest up to which a shaft goes where the network saw tights already. */
  shaft?: number
  /** The colour of the leg above the shaft, when it differs so much from the leather that it tells where the shaft ends. */
  leg?: number[]
  /** Height at rest above which the photo shows trousers and not the shoe. */
  top: number
}

/** At the collar a pixel may differ this much in hue from the leather. Below it shine and the ground colour the shoe much more. */
const EDGE_HUE = 0.3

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
  const legs = projectPoints(camera, photo.legs.points)
  const first = all.length / 3
  for (let i = 0; i < legs.length; i += 3) all.push(legs[i] - x0, legs[i + 1] - y0, legs[i + 2])
  for (let i = 0; i < photo.legs.triangles.length; i++) faces.push(first + photo.legs.triangles[i])
  const { inverse } = renderDepth(Float32Array.from(all), faces, w, h)
  const at = new Float64Array(3)
  const lit = [0, 0, 0]
  const least = 0.3 * luminance(light[0], light[1], light[2])
  const soft = { ...photo, share: around.soft }
  const cell = (2 * photo.crop.half) / photo.share.width / (shot.toPhoto(1, 0)[0] - shot.toPhoto(0, 0)[0])
  const beyond = [0, 0, 0]
  /** How far inside the shoe a pixel lies, 1 well inside, and 0 where it looks like what is beyond the border. */
  const rimOf = (x: number, y: number, rgb: number[]): number => {
    const share = shareAt(soft, x, y)
    if (share > 0.985) return share
    const d = 2 * cell
    const gx = shareAt(soft, x + d, y) - shareAt(soft, x - d, y)
    const gy = shareAt(soft, x, y + d) - shareAt(soft, x, y - d)
    const l = Math.hypot(gx, gy)
    if (l < 1e-3) return share
    shot.color(x - (gx / l) * 6 * cell, y - (gy / l) * 6 * cell, beyond)
    return Math.hypot(...beyond.map((v, k) => Math.log(v + EPS) - Math.log(rgb[k] + EPS))) < 0.4 ? 0 : share
  }
  const rgb = [0, 0, 0]
  const kinds = new Float32Array(4)
  const trims = panels.map((p, k) => (p.id === 'upper' && p.columns && around.shaft !== undefined ? trimOf(flat[k], p.rest.filter((_, i) => i % 3 === 1), p.columns, (x, y) => x > 0 && y > 0 && x < camera.width - 1 && y < camera.height - 1 && shot.material(x, y, kinds) > 0.5) : null))
  for (const panel of panels) {
    const trim = trims[panels.indexOf(panel)]
    const { points: P, normals: N, triangles: T, color, cover, weight, told } = panel
    const rim = new Float32Array(weight.length)
    const sock = around.sock ? new Float32Array(weight.length) : null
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
      if (trim) at[0] += moveAt(trim, at[0], at[1], mix(panel.rest, 1))
      const inside = shot.material(at[0], at[1], kinds)
      const shoe = shareAt(photo, at[0], at[1])
      shot.color(at[0], at[1], rgb)
      const upper = panel.id === 'upper'
      const height = mix(panel.rest, 1)
      const shaft = upper && around.shaft !== undefined && height > 0.1 && height < around.shaft
      const own = shaft && height < (panel.sure ?? 0)
      const cloth = shaft && around.leg ? 0 : shareAt({ ...photo, share: shaft ? around.over : around.cloth }, at[0], at[1])
      // skin differs from most leather in colour, and the network is unsure at the edges
      const row = places(panel, a, b, c, b0, b1, b2) / panel.height
      const bare = own ? 0 : around.skin ? (kinds[SKIN] > 0.1 || (upper && row < 0.4) ? 1 - smoothstep(0.7, 1, likeness(rgb, around.shoe, around.skin)) : 0) : smoothstep(0.3, 0.6, kinds[SKIN])
      if (upper && open) cover[i] = !around.skin ? 1 : smoothstep(0.3, 0.6, likeness(rgb, around.shoe, around.skin, 0.05))
      // the side of a foot that points at the camera is seen at a flat angle, and is still worth more than a guess
      const plain = 0.4 * smoothstep(0.1, 0.22, facing) + 0.6 * smoothstep(0.15, 0.55, facing)
      told[i] = cloth > 0.12 ? 0 : inside * plain
      const mine = own ? 1 : open && upper ? (around.skin ? smoothstep(0.55, 0.95, likeness(rgb, around.shoe, around.skin, 0.05)) : 1) : (upper ? (shaft ? (around.leg ? smoothstep(0.55, 0.75, likeness(rgb, around.shoe, around.leg)) : 1) : smoothstep(0.45, 0.85, shoe)) : smoothstep(0.4, 0.8, shoe + 0.8 * (kinds[OTHER] + kinds[CLOTH]) * (1 - cloth))) * (1 - bare) * (upper ? 1 - smoothstep(0.1, 0.4, cloth) : 1)
      const edge = upper ? smoothstep(0.005, 0.03, 1 - row) : 1
      if (sock && around.sock && upper && height > 0.045 && Math.hypot(Math.log((rgb[0] + EPS) / (rgb[1] + EPS)) - around.sock.hue[0], Math.log((rgb[2] + EPS) / (rgb[1] + EPS)) - around.sock.hue[1]) > lerp(around.sock.limit, Math.min(EDGE_HUE, around.sock.limit), smoothstep(around.sock.from - 0.03, around.sock.from - 0.01, height))) {
        sock[i] = 1
        return
      }
      if (around.cuff && upper && height > 0.045 && onCuff(around.cuff, rgb) > 0.45) {
        panel.cuff ??= { color: new Float32Array(color.length), weight: new Float32Array(weight.length) }
        shade(light, nx, ny, nz, lit)
        for (let k = 0; k < 3; k++) panel.cuff.color[i * 3 + k] = rgb[k] / Math.max(lit[k], least, 0.02)
        panel.cuff.weight[i] = inside * plain
        return
      }
      if (upper && row > 0.5 && around.floor.some((f) => Math.hypot(Math.log((rgb[0] + EPS) / (rgb[1] + EPS)) - f[0], Math.log((rgb[2] + EPS) / (rgb[1] + EPS)) - f[1]) < 0.45)) return
      const sure = height > around.top ? 0 : mine * inside * edge * plain
      // the straps of open shoes are found later, and then more of what was seen turns out to be leather
      if (sure <= 0.01 && !(open && upper && told[i] > 0.01)) return
      shade(light, nx, ny, nz, lit)
      panel.shown ??= new Float32Array(color.length)
      panel.seen ??= new Float32Array(color.length)
      for (let k = 0; k < 3; k++) {
        color[i * 3 + k] = rgb[k] / Math.max(lit[k], least, 0.02)
        panel.shown[i * 3 + k] = rgb[k] / Math.max(lit[k], 0.02)
        panel.seen[i * 3 + k] = rgb[k]
      }
      weight[i] = sure
      rim[i] = own ? SURELY : shaft ? 1 : rimOf(at[0], at[1], rgb)
    })
    dropStrange(panel, rim, around)
    // threads of the sock may have the hue of the leather: what lies among them is sock
    if (sock) {
      const near = gaussianBlur({ width: panel.width, height: panel.height, data: sock }, 5).data
      for (let i = 0; i < sock.length; i++) weight[i] *= 1 - smoothstep(0.15, 0.4, near[i])
    }
    // what is seen ends in a soft edge
    for (const known of [weight, told]) {
      const near = gaussianBlur({ width: panel.width, height: panel.height, data: known.map((v) => smoothstep(0, 0.3, v)) }, 5).data
      for (let i = 0; i < known.length; i++) known[i] *= smoothstep(0.45, 0.95, near[i])
    }
  }
}

/** Where a hue lies on the way from that of the shoe (0) to that of the trousers (1). What is as dark as the shoe is shoe. */
export function onCuff({ shoe, cloth, least }: NonNullable<Surroundings['cuff']>, [r, g, b]: number[]): number {
  if (Math.log(r + EPS) + Math.log(g + EPS) + Math.log(b + EPS) < 3 * least) return 0
  const hue = [Math.log((r + EPS) / (g + EPS)), Math.log((b + EPS) / (g + EPS))]
  const way = [cloth[0] - shoe[0], cloth[1] - shoe[1]]
  return ((hue[0] - shoe[0]) * way[0] + (hue[1] - shoe[1]) * way[1]) / Math.max(1e-6, way[0] ** 2 + way[1] ** 2)
}

/** Stands for a place that is leather, whatever its colour. */
const SURELY = 2

/** Forgets ground that was taken for the edge of a shoe, and skin for its collar: both have the wrong colour, and lie at the border. */
function dropStrange({ id, width, height, color, weight }: Panel, rim: Float32Array, { ground, skin }: Surroundings): void {
  const usual = middleOf([{ color, weight: weight.map((w, i) => (rim[i] > 0.98 ? w : 0)) }])
  if (!usual) return
  const level = Math.log(luminance(usual[0], usual[1], usual[2]) + EPS)
  const collar = id === 'upper' && skin ? 0.42 * height * width : 0
  const gone = new Float32Array(weight.length)
  for (let i = 0; i < weight.length; i++) {
    if (!weight[i] || rim[i] === SURELY) continue
    const rgb = [color[i * 3], color[i * 3 + 1], color[i * 3 + 2]]
    const off = Math.abs(Math.log(luminance(rgb[0], rgb[1], rgb[2]) + EPS) - level)
    if (i < collar && skin && likeness(rgb, usual, skin) < 0.93 && hueOf(rgb) > hueOf(usual) + 0.15) gone[i] = 1
    else if (rim[i] === 0) gone[i] = 1
    else if (rim[i] < 0.97 && ground && likeness(rgb, usual, ground) < 0.4) gone[i] = 1
    else if (id === 'wall' && rim[i] < 0.999 && off > (rim[i] < 0.97 ? 1.1 : 1.8)) gone[i] = 1
  }
  const near = gaussianBlur({ width, height, data: gone }, 3).data
  for (let i = 0; i < weight.length; i++) weight[i] *= 1 - smoothstep(0.1, 0.3, near[i])
}

/** How much redder than blue a colour is. Skin always is. */
const hueOf = ([r, , b]: ArrayLike<number> & Iterable<number>) => Math.log((r + EPS) / (b + EPS))

const places = ({ places: p }: Panel, a: number, b: number, c: number, b0: number, b1: number, b2: number) => b0 * p[(a / 3) * 2 + 1] + b1 * p[(b / 3) * 2 + 1] + b2 * p[(c / 3) * 2 + 1]

/** Where a colour lies on the way from another one (0) to that of the shoe (1). Always 1 when these two are alike. */
export function likeness(rgb: ArrayLike<number>, shoe: number[], other: number[], least = 0.3): number {
  let [along, far] = [0, 0]
  for (let k = 0; k < 3; k++) {
    const way = Math.log(shoe[k] + EPS) - Math.log(other[k] + EPS)
    along += way * (Math.log(rgb[k] + EPS) - Math.log(other[k] + EPS))
    far += way * way
  }
  return far < least ? 1 : along / far
}

/** Whether two colours are far enough apart for `likeness` to tell them. */
export const likenessKnown = (shoe: number[], other: number[], least = 0.3): boolean => shoe.reduce((sum, v, k) => sum + (Math.log(v + EPS) - Math.log(other[k] + EPS)) ** 2, 0) >= least

export type Picture = Pick<Panel, 'width' | 'height' | 'color' | 'cover' | 'weight' | 'told'>

/** The same sheet seen from the other side of the foot. */
function mirrored({ width: w, height: h, color, cover, weight, told }: Picture): Picture {
  const out: Picture = { width: w, height: h, color: new Float32Array(color.length), cover: new Float32Array(cover.length), weight: new Float32Array(weight.length), told: new Float32Array(weight.length) }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [i, j] = [y * w + x, y * w + w - 1 - x]
      for (let k = 0; k < 3; k++) out.color[i * 3 + k] = color[j * 3 + k]
      out.cover[i] = cover[j]
      out.weight[i] = weight[j] * 0.8
      out.told[i] = told[j] * 0.8
    }
  return out
}

/** Coarser grid on which tones are compared. */
const COARSE = 4

/** Fills what a picture does not show from another one, in the tone that the first has at the border, which may differ by up to `most` as a log. */
function fill(top: Picture, below: Picture, most: number): Picture {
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
    // light differs from place to place, and its colour hardly
    const all = [0, 1, 2].map((k) => step.data[j * 3 + k] / both.data[j])
    const mean = (all[0] + all[1] + all[2]) / 3
    for (let k = 0; k < 3; k++) step.data[j * 3 + k] = clamp(mean, -most, most) + clamp(all[k] - mean, -0.07, 0.07)
    both.data[j] = 1
  }
  if (any) pullPush(step, both)
  const out: Picture = { width: w, height: h, color: new Float32Array(w * h * 3), cover: new Float32Array(w * h), weight: new Float32Array(w * h), told: new Float32Array(w * h) }
  const steps = [0, 1, 2].map((k) => gaussianBlur({ width: cw, height: ch, data: Float32Array.from({ length: cw * ch }, (_, j) => step.data[j * 3 + k]) }, 2))
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const t = below.weight[i] < 0.01 ? (top.weight[i] > 0 ? 1 : 0) : better(top.weight[i], below.weight[i])
      for (let k = 0; k < 3; k++) {
        const gain = t < 1 && any ? Math.exp(samplePlane(steps[k], (x + 0.5) / COARSE, (y + 0.5) / COARSE)) : 1
        out.color[i * 3 + k] = t * top.color[i * 3 + k] + (1 - t) * below.color[i * 3 + k] * gain
      }
      const s = below.told[i] < 0.01 ? (top.told[i] > 0 ? 1 : 0) : smoothstep(0.08, 0.6, top.told[i])
      out.cover[i] = s * top.cover[i] + (1 - s) * below.cover[i]
      out.told[i] = Math.max(top.told[i], below.told[i])
      out.weight[i] = Math.max(top.weight[i], below.weight[i])
    }
  return out
}

/** Share of the first of two views. A clear one of the other shoe beats a flat one of this shoe, and two that lie across each other would blur. */
const better = (top: number, below: number): number => smoothstep(0.35, 0.65, (top * top) / Math.max(1e-6, top * top + (0.6 * below) ** 2)) * smoothstep(0.02, 0.12, top)

/** Differences in tone between two views of leather whose light was taken out, and of anything else. */
const EVENED = 0.12
const LIT = 0.8

/** Completes the same sheet of both shoes. `usual` is the colour of a sheet that the photo shows nowhere, `finish` fills what neither shoe shows. */
export function completePair(pair: (Picture | null | undefined)[], usual: number[], finish: (picture: Picture, usual: number[], main: ReturnType<typeof mainOf>) => void = settle): Picture[] {
  const blank = (like: Picture): Picture => ({ ...like, color: new Float32Array(like.color.length), cover: new Float32Array(like.cover.length).fill(1), weight: new Float32Array(like.weight.length), told: new Float32Array(like.weight.length) })
  const some = pair.find((p) => p) as Picture
  const own = pair.map((p): Picture => p ?? blank(some))
  const most = finish === settle ? EVENED : LIT
  // one colour for both shoes
  const seen = own.reduce((sum, { weight }) => sum + weight.reduce((all, w) => all + smoothstep(0.05, 0.3, w), 0) / weight.length, 0)
  const main = seen > 0.03 ? mainOf(own, 'id' in some && some.id !== 'upper') : null
  return own.map((mine, side) => {
    const other = own[1 - side]
    let picture = fill(mine, other, most)
    picture = fill(picture, mirrored(mine), most)
    picture = fill(picture, mirrored(other), most)
    finish(picture, usual, main)
    return picture
  })
}

/** Gives the places that no view shows the usual colour of the sheet, with the grain of what is seen elsewhere. */
function settle({ width: w, height: h, color, cover, weight, told }: Picture, usual: number[], main: ReturnType<typeof mainOf>): void {
  const known = weight.map((v) => smoothstep(0.05, 0.3, v))
  pullPush({ width: w, height: h, channels: 1, data: cover }, { width: w, height: h, data: told.map((v) => smoothstep(0.05, 0.3, v)) })
  const share = known.reduce((sum, v) => sum + v, 0) / known.length
  const mean = main?.color ?? usual
  // between white laces and dark leather there is no grey
  const [from, to] = main?.mixed ? [0.25, 0.6] : [0, 0.3]
  if (share > 0) pullPush({ width: w, height: h, channels: 3, data: color }, { width: w, height: h, data: known })
  const near = gaussianBlur({ width: w, height: h, data: known }, 22).data
  const grain = share > 0.02 ? grainOf({ width: w, height: h, color, weight }) : null
  for (let i = 0; i < known.length; i++) {
    if (known[i] > 0.99) continue
    const t = smoothstep(from, to, near[i])
    const gain = grain ? Math.exp((1 - known[i]) * clamp(0.5 * grain(i % w, (i / w) | 0), -0.045, 0.045)) : 1
    for (let k = 0; k < 3; k++) color[i * 3 + k] = (mean[k] + (color[i * 3 + k] - mean[k]) * t) * gain
  }
}

/** Middle colour of what is known of some pictures. */
export function middleOf(pictures: Pick<Picture, 'color' | 'weight'>[], part = 0.5): number[] | null {
  const lists: number[][] = [[], [], []]
  for (const { color, weight } of pictures) for (let i = 0; i < weight.length; i += 7) if (weight[i] > 0.5) for (let k = 0; k < 3; k++) lists[k].push(color[i * 3 + k])
  if (lists[0].length < 20) return null
  return lists.map((list) => list.sort((a, b) => a - b)[Math.floor(list.length * part)])
}

/**
 * How much of an open shoe is leather, the same for both shoes and both sides of the foot. Straps are seen from one side
 * only, and pieces from different views never fit together exactly.
 */
export function strapsOf(pair: (Panel | null)[]): { cover: Float32Array; told: Float32Array } {
  const some = pair.find((p) => p !== null) as Panel
  const sum = new Float32Array(some.cover.length)
  const total = new Float32Array(some.cover.length)
  for (const panel of pair) {
    if (!panel) continue
    for (const { cover, told } of [panel, mirrored(panel)])
      for (let i = 0; i < sum.length; i++) {
        sum[i] += told[i] * cover[i]
        total[i] += told[i]
      }
  }
  const { width, height } = some
  const data = sum.map((v, i) => v / Math.max(1e-3, total[i]))
  pullPush({ width, height, channels: 1, data }, { width, height, data: total.map((w) => smoothstep(0.05, 0.3, w)) })
  return { cover: data, told: total }
}
