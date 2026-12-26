/** The photo as a source of colour: where each surface point is seen, how well, and what is in front of it. */
import { distanceTo, gaussianBlur, samplePlane, type Plane, type Rgba } from '@/core/image'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import { smoothstep } from '@/core/linalg'
import type { Detail, NormalMap, Reading, View } from '@/photo/types'
import { fringeOf } from './fringe'

/** Materials in the order of `Shot.material`. */
export const HAIR = 0
export const SKIN = 1
export const CLOTH = 2
export const OTHER = 3

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

/** Share of a view beside its border in which it fades out. */
const BAND = 0.12
/** Pixels to the border of a view, without the outermost ones. */
const within = (u: number, v: number, size: number) => Math.min(u, v, size - u, size - v) - 6

interface Entry {
  view: View
  /** Pixels to the edge of the person. */
  border: Plane
  /** How much the background shines through at the edge. */
  fringe: Plane
  /** Share of skin and of hair around a pixel. */
  skin: Plane
  hair: Plane
  /** Pixels to the nearest skin. */
  away: Plane
}

/** The same photo is asked for many things. */
const fringes = new WeakMap<View, Plane>()

export class Shot {
  /** The photo's camera in pixels of the detail image. */
  readonly camera: PhotoCamera
  readonly image: Rgba
  private readonly inverse: Plane
  private readonly front: Plane
  /** The head and the whole person. */
  private readonly near: Entry
  private readonly far: Entry
  private readonly seen = new Float64Array(3)

  /** `points` and `triangles` are everything that can hide something: skin and clothes in camera space. */
  constructor(
    private readonly detail: Detail,
    camera: PhotoCamera,
    reading: Pick<Reading, 'body' | 'head'>,
    points: Float32Array,
    triangles: ArrayLike<number>,
  ) {
    const { image, x, y, scale } = detail
    this.image = image
    this.camera = { width: image.width, height: image.height, focal: camera.focal * scale, cx: (camera.cx - x) * scale, cy: (camera.cy - y) * scale }
    this.inverse = renderDepth(projectPoints(this.camera, points), triangles, image.width, image.height).inverse
    this.front = widen(this.inverse, Math.max(1, Math.round((0.0025 * this.camera.focal) / distance(points))))
    const [near, far] = [reading.head, reading.body].map((view) => {
      const { bodySkin, faceSkin } = view.classes
      const border = distanceTo({ ...view.matte, data: view.matte.data.map((a) => 1 - a) }, 0.5)
      if (!fringes.has(view)) fringes.set(view, fringeOf(view, border))
      return {
        view,
        border,
        fringe: fringes.get(view)!,
        skin: gaussianBlur({ ...bodySkin, data: bodySkin.data.map((v, i) => v + faceSkin.data[i]) }, 2.2),
        hair: gaussianBlur(view.classes.hair, 4),
        away: distanceTo({ ...bodySkin, data: bodySkin.data.map((v, i) => v + faceSkin.data[i]) }, 0.5),
      }
    })
    this.near = near
    this.far = far
  }

  /** Pixel position of a camera-space point. */
  place(px: number, py: number, pz: number, out: Float64Array): void {
    const inv = -1 / pz
    out[0] = this.camera.cx + this.camera.focal * px * inv
    out[1] = this.camera.cy - this.camera.focal * py * inv
    out[2] = inv
  }

  /** Pixel of the whole photo for a pixel of the detail image. */
  toPhoto(x: number, y: number): [number, number] {
    return [x / this.detail.scale + this.detail.x, y / this.detail.scale + this.detail.y]
  }

  /** 1 when nothing lies in front of a point, fading to 0 beside things that do. */
  visible(x: number, y: number, inv: number, slack = 0.006): number {
    const { width: w, height: h, data } = this.inverse
    const i = x | 0
    const j = y | 0
    if (i < 1 || j < 1 || i >= w - 1 || j >= h - 1) return 0
    const depth = 1 / inv
    const at = j * w + i
    if (data[at] > 0 && depth - 1 / data[at] > slack) return 0
    // colour bleeds over the edges of whatever stands well in front
    const front = this.front.data[at]
    return front > 0 && depth - 1 / front > 0.03 ? 0.15 : 1
  }

  /**
   * Adds up what the views tell about a pixel. The closer one ends across arms and chest. The networks see things a little
   * differently in both, so it fades out towards its border. False where no view reaches.
   */
  private read(x: number, y: number, add: (entry: Entry, u: number, v: number, share: number) => void): boolean {
    const X = x / this.detail.scale + this.detail.x
    const Y = y / this.detail.scale + this.detail.y
    const { near, far } = this
    const [k, l] = [near.view.size / (2 * near.view.crop.half), far.view.size / (2 * far.view.crop.half)]
    const u = (X - near.view.crop.cx + near.view.crop.half) * k
    const v = (Y - near.view.crop.cy + near.view.crop.half) * k
    const s = (X - far.view.crop.cx + far.view.crop.half) * l
    const t = (Y - far.view.crop.cy + far.view.crop.half) * l
    const [inNear, inFar] = [within(u, v, near.view.size), within(s, t, far.view.size)]
    if (inNear <= 0 && inFar <= 0) return false
    const share = inNear <= 0 ? 0 : inFar <= 0 ? 1 : smoothstep(0, BAND * near.view.size, inNear)
    if (share > 0) add(near, u, v, share)
    if (share < 1) add(far, s, t, 1 - share)
    return true
  }

  /** Shares of hair, skin, cloth and other things at a pixel. Returns how safely it lies inside the person. */
  material(x: number, y: number, out: Float32Array): number {
    let safe = 0
    out[HAIR] = out[SKIN] = out[CLOTH] = out[OTHER] = 0
    this.read(x, y, ({ view: { classes, crop, size }, border, fringe }, u, v, share) => {
      out[HAIR] += share * samplePlane(classes.hair, u, v)
      out[SKIN] += share * (samplePlane(classes.bodySkin, u, v) + samplePlane(classes.faceSkin, u, v))
      out[CLOTH] += share * samplePlane(classes.clothes, u, v)
      out[OTHER] += share * samplePlane(classes.other, u, v)
      // the outermost pixels mix with the background
      safe += share * smoothstep(0.6, 2.4, (samplePlane(border, u, v) * 2 * crop.half) / size) * (1 - samplePlane(fringe, u, v))
    })
    return safe
  }

  /** 1 for pixels with nothing but skin around them, so that strands, collars and their shadows stay out. */
  pureSkin(x: number, y: number): number {
    let pure = 0
    this.read(x, y, ({ skin }, u, v, share) => (pure += share * smoothstep(0.72, 0.95, samplePlane(skin, u, v))))
    return pure
  }

  /** Share of hair within a few pixels. */
  hairAround(x: number, y: number): number {
    let sum = 0
    this.read(x, y, ({ hair }, u, v, share) => (sum += share * samplePlane(hair, u, v)))
    return sum
  }

  /** Pixels to the nearest skin in the photo, as far as the views reach. */
  skinAway(x: number, y: number): number {
    let sum = 0
    const known = this.read(x, y, ({ away, view: { crop, size } }, u, v, share) => (sum += (share * samplePlane(away, u, v) * 2 * crop.half * this.detail.scale) / size))
    return known ? sum : Infinity
  }

  /** Camera-space normal the network saw at a pixel, or false outside the views. */
  normal(x: number, y: number, out: Float64Array): boolean {
    const seen = this.seen.fill(0)
    const known = this.read(x, y, ({ view }, u, v, share) => {
      sampleNormal(view.normals, u, v, out)
      for (let c = 0; c < 3; c++) seen[c] += share * out[c]
    })
    if (!known) return false
    const l = Math.hypot(seen[0], seen[1], seen[2]) || 1
    for (let c = 0; c < 3; c++) out[c] = seen[c] / l
    return true
  }

  /** Sharp colour (Catmull-Rom) in linear light. */
  color(x: number, y: number, out: Float32Array | number[]): void {
    const { width: w, height: h, data } = this.image
    const fx = x - 0.5
    const fy = y - 0.5
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const wx = weights(fx - x0, KX)
    const wy = weights(fy - y0, KY)
    let r = 0
    let g = 0
    let b = 0
    let low0 = 1
    let low1 = 1
    let low2 = 1
    let high0 = 0
    let high1 = 0
    let high2 = 0
    for (let j = 0; j < 4; j++) {
      const row = Math.min(h - 1, Math.max(0, y0 - 1 + j)) * w
      for (let i = 0; i < 4; i++) {
        const o = (row + Math.min(w - 1, Math.max(0, x0 - 1 + i))) * 4
        const k = wx[i] * wy[j]
        const cr = LINEAR[data[o]]
        const cg = LINEAR[data[o + 1]]
        const cb = LINEAR[data[o + 2]]
        r += k * cr
        g += k * cg
        b += k * cb
        if ((i === 1 || i === 2) && (j === 1 || j === 2)) {
          low0 = Math.min(low0, cr)
          low1 = Math.min(low1, cg)
          low2 = Math.min(low2, cb)
          high0 = Math.max(high0, cr)
          high1 = Math.max(high1, cg)
          high2 = Math.max(high2, cb)
        }
      }
    }
    // no halos beyond the four nearest pixels, apart from a little crispness
    out[0] = Math.min(high0 * 1.06, Math.max(low0 * 0.94, r))
    out[1] = Math.min(high1 * 1.06, Math.max(low1 * 0.94, g))
    out[2] = Math.min(high2 * 1.06, Math.max(low2 * 0.94, b))
  }
}

const KX = new Float64Array(4)
const KY = new Float64Array(4)
function weights(t: number, out: Float64Array): Float64Array {
  const t2 = t * t
  const t3 = t2 * t
  out[0] = -0.5 * t3 + t2 - 0.5 * t
  out[1] = 1.5 * t3 - 2.5 * t2 + 1
  out[2] = -1.5 * t3 + 2 * t2 + 0.5 * t
  out[3] = 0.5 * t3 - 0.5 * t2
  return out
}

function sampleNormal(map: NormalMap, x: number, y: number, out: Float64Array): void {
  const { width: w, height: h, data } = map
  const fx = Math.min(Math.max(x - 0.5, 0), w - 1.001)
  const fy = Math.min(Math.max(y - 0.5, 0), h - 1.001)
  const x0 = fx | 0
  const y0 = fy | 0
  const tx = fx - x0
  const ty = fy - y0
  const o = (y0 * w + x0) * 3
  for (let c = 0; c < 3; c++) {
    const top = data[o + c] * (1 - tx) + data[o + 3 + c] * tx
    const low = data[o + w * 3 + c] * (1 - tx) + data[o + w * 3 + 3 + c] * tx
    out[c] = top * (1 - ty) + low * ty
  }
  const l = Math.hypot(out[0], out[1], out[2]) || 1
  for (let c = 0; c < 3; c++) out[c] /= l
}

function distance(points: Float32Array): number {
  let sum = 0
  for (let i = 2; i < points.length; i += 3) sum -= points[i]
  return (sum * 3) / points.length
}

/** Largest value within a square, which for inverse depth is the nearest surface around a pixel. */
function widen(src: Plane, radius: number): Plane {
  const { width: w, height: h } = src
  const across = new Float32Array(src.data.length)
  const out = new Float32Array(src.data.length)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let most = 0
      for (let i = Math.max(0, x - radius); i <= Math.min(w - 1, x + radius); i++) most = Math.max(most, src.data[y * w + i])
      across[y * w + x] = most
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let most = 0
      for (let j = Math.max(0, y - radius); j <= Math.min(h - 1, y + radius); j++) most = Math.max(most, across[j * w + x])
      out[y * w + x] = most
    }
  return { width: w, height: h, data: out }
}
