/**
 * What one view of the photo says about hair: where it is, which way it runs, how far away it is and which colour
 * it has. Works on a smaller grid than the view, because the photo itself rarely has more detail.
 */
import type { PhotoSurface } from '@/avatar/types'
import { byteToLinear, distanceTo, floatImage, gaussianBlur, plane, pullPush, samplePlane, type FloatImage, type Plane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { PhotoCamera } from '@/core/raster'
import type { BodyField } from './field'

/** Distance in pixels to the edge of a mask: positive inside, negative outside. */
export function signedDistance(mask: Plane, threshold = 0.5): Plane {
  const inside = distanceTo({ ...mask, data: mask.data.map((v) => 1 - v) }, 1 - threshold)
  const outside = distanceTo(mask, threshold)
  return { width: mask.width, height: mask.height, data: inside.data.map((v, i) => Math.min(v, 1e4) - Math.min(outside.data[i], 1e4)) }
}

export class PhotoHair {
  readonly size: number
  readonly camera: PhotoCamera
  /** Share of hair in each pixel. */
  readonly mask: Plane
  /** Share of bare skin in each pixel. */
  readonly bare: Plane
  /** Pixels to the edge of the hair, positive inside. */
  readonly edge: Plane
  /** Pixels to bare skin inside the hair; the end of the hair against the background is no hairline. */
  get skinEdge(): Plane {
    return (this.toSkin ??= signedDistance({ ...this.mask, data: this.mask.data.map((m, i) => Math.max(m, 1 - this.bare.data[i])) }))
  }
  private toSkin?: Plane
  /** Pixels to where the photo shows neither hair nor anything that could hide it, positive inside. */
  get screen(): Plane {
    return (this.toScreen ??= signedDistance({ ...this.mask, data: this.mask.data.map((m, i) => (this.front.data[i] > 0 ? 1 : m)) }))
  }
  private toScreen?: Plane
  /** Distance along the view axis to whatever is visible, 0 for background. */
  readonly front: Plane
  /** The same for hair only, continued smoothly beyond its edge. */
  readonly depth: Plane
  /** Linear colour of the hair, continued beyond its edge. */
  readonly color: FloatImage
  /** The picture itself, on its own finer grid. */
  private readonly source: PhotoSurface['view']
  /** Line direction as (cos 2a, sin 2a) times how clearly it is visible. */
  readonly lines: FloatImage
  /** Direction from root to tip in pixels (x right, y down), about unit length. Filled by solveFlow. */
  readonly flow: FloatImage
  /** Mean strength of the fine lines, for telling smooth from textured hair. */
  readonly texture: number

  /** Patches of hair that are smaller than `speck` times the largest one are left out, and so are threads narrower than `thin` pixels to each side. */
  constructor(surface: PhotoSurface, size: number, speck = 0.015, thin = 0) {
    const { view, camera, depth } = surface
    this.source = view
    this.size = size
    const s = size / view.size
    this.camera = { width: size, height: size, focal: camera.focal * s, cx: camera.cx * s, cy: camera.cy * s }
    this.mask = plane(size, size)
    this.front = plane(size, size)
    this.bare = plane(size, size)
    const linear = floatImage(size, size, 3)
    const n = Math.max(1, Math.round(1 / s))
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const i = y * size + x
        let weight = 0
        for (let j = 0; j < n; j++)
          for (let k = 0; k < n; k++) {
            const at = Math.min(view.size - 1, Math.floor((y + (j + 0.5) / n) / s)) * view.size + Math.min(view.size - 1, Math.floor((x + (k + 0.5) / n) / s))
            const m = view.classes.hair.data[at] * view.matte.data[at]
            this.mask.data[i] += m / (n * n)
            this.bare.data[i] += ((view.classes.faceSkin.data[at] + view.classes.bodySkin.data[at]) * view.matte.data[at]) / (n * n)
            const w = m * m + 1e-4
            weight += w
            for (let c = 0; c < 3; c++) linear.data[i * 3 + c] += w * byteToLinear(view.image.data[at * 4 + c])
          }
        for (let c = 0; c < 3; c++) linear.data[i * 3 + c] /= weight
        this.front.data[i] = depth.data[Math.min(view.size - 1, Math.floor((y + 0.5) / s)) * view.size + Math.min(view.size - 1, Math.floor((x + 0.5) / s))]
      }
    const all = thin ? this.mask.data.slice() : null
    if (thin) this.dropThreads(thin)
    this.keepLargeParts(speck)
    if (all) followLocks(this.mask, all)
    this.edge = signedDistance(this.mask)
    // Edge pixels mix hair with what is behind it, so their colour comes from further inside.
    const sure = plane(size, size)
    const known = plane(size, size)
    for (let i = 0; i < size * size; i++) {
      sure.data[i] = this.mask.data[i] > 0.9 && this.edge.data[i] > 1.5 ? 1 : this.mask.data[i] > 0.75 ? 0.02 : 0
      known.data[i] = this.edge.data[i] > 1 && this.front.data[i] > 0 ? 1 : 0
    }
    this.color = linear
    pullPush(this.color, sure)
    const filled = { ...floatImage(size, size, 1), data: this.front.data.slice() }
    pullPush(filled, known)
    this.depth = { width: size, height: size, data: filled.data }
    this.lines = floatImage(size, size, 2)
    this.texture = this.findLines()
    this.flow = floatImage(size, size, 2)
  }

  /**
   * Finds the place where the line of sight through a pixel comes closest to the skin, or enters it. Returns the
   * distance along the axis; `near.gap` is the space to the skin there, 0 when the line hits the body.
   */
  approach(field: BodyField, x: number, y: number, from: number, to: number, near: { gap: number }): number {
    const { camera } = this
    const rx = (x - camera.cx) / camera.focal
    const ry = (camera.cy - y) / camera.focal
    let least = Infinity
    let at = from
    for (let d = from; d < to; ) {
      const h = field.at(rx * d, ry * d, -d)
      if (h < least) {
        least = h
        at = d
      }
      if (h <= 0.001) break
      // the distance itself is a safe step
      d += Math.max(0.003, h * 0.9)
    }
    near.gap = Math.max(0, least)
    return at
  }

  /**
   * Hair lies on the head and the shoulders, but its measured distance is only good to a few centimetres. Puts
   * hair in front of the body at the height that the outline shows, and hair beside it near the body's own depth: above
   * `jaw` it stands on the head, below it may hang anywhere.
   */
  settle(field: BodyField, height: (x: number, y: number, z: number) => number, nearest: number, jaw: number): void {
    const { size, camera, mask, depth } = this
    const known = plane(size, size)
    const half = floatImage(size, size, 1)
    const near = { gap: 0 }
    for (let y = 0; y < size; y += 2)
      for (let x = 0; x < size; x += 2) {
        const i = y * size + x
        if (mask.data[i] < 0.4) continue
        const rx = (x + 1 - camera.cx) / camera.focal
        const ry = (camera.cy - y - 1) / camera.focal
        const measured = Math.max(depth.data[i], nearest)
        const at = this.approach(field, x + 1, y + 1, nearest, measured + 0.25, near)
        const free = smoothstep(jaw + 0.03, jaw - 0.13, ry * at)
        let d = Math.min(at + 0.012 + 0.07 * free, Math.max(at - 0.012 - 0.018 * free, measured))
        if (near.gap < 0.004) {
          const goal = height(rx * at, ry * at, -at)
          d = at
          while (d > at - 0.09 && field.at(rx * d, ry * d, -d) < goal) d -= 0.002
          d = Math.min(d, Math.max(measured, d - 0.03))
        }
        for (const j of [i, i + 1, i + size, i + size + 1]) {
          half.data[j] = d
          known.data[j] = 1
        }
      }
    const filled = { ...half }
    pullPush(filled, known)
    this.depth.data.set(gaussianBlur({ width: size, height: size, data: filled.data }, 3.5).data)
  }

  /** The matte draws lines along arms and fences, and locks that followed them would stick out of the hair like thorns. */
  private dropThreads(thin: number): void {
    const { mask } = this
    const inside = signedDistance(mask)
    const near = distanceTo({ ...mask, data: inside.data.map((d) => (d > thin ? 1 : 0)) }, 0.5)
    for (let i = 0; i < mask.data.length; i++) mask.data[i] *= 1 - smoothstep(thin + 1, thin + 3, near.data[i])
  }

  /** Drops specks that are not connected to a sizeable patch of hair. */
  private keepLargeParts(speck: number): void {
    const { size, mask } = this
    const label = new Int32Array(size * size).fill(-1)
    const areas: number[] = []
    const stack: number[] = []
    for (let i = 0; i < label.length; i++) {
      if (label[i] >= 0 || mask.data[i] < 0.3) continue
      let area = 0
      stack.push(i)
      label[i] = areas.length
      while (stack.length) {
        const j = stack.pop()!
        area++
        const x = j % size
        for (const k of [x > 0 ? j - 1 : -1, x < size - 1 ? j + 1 : -1, j - size, j + size])
          if (k >= 0 && k < label.length && label[k] < 0 && mask.data[k] >= 0.3) {
            label[k] = areas.length
            stack.push(k)
          }
      }
      areas.push(area)
    }
    const least = Math.max(12, Math.max(0, ...areas) * speck)
    for (let i = 0; i < label.length; i++) if (label[i] < 0 ? mask.data[i] < 0.08 : areas[label[i]] < least) mask.data[i] = 0
  }

  /** Structure tensor of the fine detail at two scales. Lines run across the strongest change. */
  private findLines(): number {
    const { size, color, mask, lines } = this
    const n = size * size
    const light = plane(size, size)
    // logarithm: the same strand contrast counts the same in light and in dark hair
    for (let i = 0; i < n; i++) light.data[i] = Math.log(0.02 + 0.3 * color.data[i * 3] + 0.6 * color.data[i * 3 + 1] + 0.1 * color.data[i * 3 + 2])
    let strength = 0
    let area = 0
    for (const [fine, broad, share] of [[0.8, 4, 1], [1.6, 7, 0.8]] as const) {
      const base = gaussianBlur(light, fine)
      const low = gaussianBlur(light, fine * 4)
      const d = plane(size, size)
      for (let i = 0; i < n; i++) d.data[i] = base.data[i] - low.data[i]
      const xx = plane(size, size)
      const xy = plane(size, size)
      const yy = plane(size, size)
      for (let y = 1; y < size - 1; y++)
        for (let x = 1; x < size - 1; x++) {
          const i = y * size + x
          const m = mask.data[i]
          if (m < 0.2) continue
          const a = d.data
          const gx = (a[i - size + 1] + 2 * a[i + 1] + a[i + size + 1] - a[i - size - 1] - 2 * a[i - 1] - a[i + size - 1]) / 8
          const gy = (a[i + size - 1] + 2 * a[i + size] + a[i + size + 1] - a[i - size - 1] - 2 * a[i - size] - a[i - size + 1]) / 8
          xx.data[i] = m * gx * gx
          xy.data[i] = m * gx * gy
          yy.data[i] = m * gy * gy
        }
      const [sx, sm, sy] = [xx, xy, yy].map((p) => gaussianBlur(p, broad * 0.55))
      for (let i = 0; i < n; i++) {
        if (mask.data[i] < 0.2) continue
        const sum = sx.data[i] + sy.data[i]
        const diff = sx.data[i] - sy.data[i]
        const cross = 2 * sm.data[i]
        const clear = Math.hypot(diff, cross) / (sum + 2e-5)
        const l = Math.hypot(diff, cross) || 1
        // the line lies at right angles to the gradient, which flips the sign in doubled angles
        lines.data[i * 2] += (-diff / l) * clear * share * 0.6
        lines.data[i * 2 + 1] += (-cross / l) * clear * share * 0.6
        if (share === 1) {
          strength += Math.sqrt(sum) * mask.data[i]
          area += mask.data[i]
        }
      }
    }
    return area ? strength / area : 0
  }

  /**
   * Gives every line a direction. `prior` holds the expected direction per pixel, whose length says how sure it
   * is; measured lines take the sign that agrees with their surroundings, and gaps are filled from there.
   */
  solveFlow(prior: Float32Array, rounds = 70): void {
    const { size, mask, lines, flow } = this
    const f = flow.data
    f.set(prior)
    const next = new Float32Array(f.length)
    const cells: number[] = []
    for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) if (mask.data[y * size + x] > 0.15) cells.push(y * size + x)
    // half angles once, up front
    const line = new Float32Array(size * size * 3)
    for (const i of cells) {
      const c = lines.data[i * 2]
      const s = lines.data[i * 2 + 1]
      const angle = Math.atan2(s, c) / 2
      line[i * 3] = Math.cos(angle)
      line[i * 3 + 1] = Math.sin(angle)
      line[i * 3 + 2] = Math.min(1, Math.hypot(c, s) * 1.3) ** 2
    }
    for (let round = 0; round < rounds; round++) {
      const pull = round < 12 ? 0.15 : 0.6
      const hold = round < 12 ? 0.5 : 0.04
      for (const i of cells) {
        let x = 0
        let y = 0
        let w = 0
        for (const j of [i - 1, i + 1, i - size, i + size]) {
          const m = mask.data[j]
          if (m <= 0.15) continue
          x += f[j * 2] * m
          y += f[j * 2 + 1] * m
          w += m
        }
        if (w > 0) {
          x /= w
          y /= w
        }
        const c = line[i * 3 + 2] * pull
        const sign = line[i * 3] * x + line[i * 3 + 1] * y < 0 ? -1 : 1
        x = x * (1 - c) + sign * line[i * 3] * c + prior[i * 2] * hold
        y = y * (1 - c) + sign * line[i * 3 + 1] * c + prior[i * 2 + 1] * hold
        const l = Math.hypot(x, y)
        const g = l > 1 ? 1 / l : 1
        next[i * 2] = x * g
        next[i * 2 + 1] = y * g
      }
      for (const i of cells) {
        f[i * 2] = next[i * 2]
        f[i * 2 + 1] = next[i * 2 + 1]
      }
    }
    // carry the directions a little beyond the edge, for strands that wander outside
    const known = plane(size, size)
    for (const i of cells) known.data[i] = 1
    pullPush(flow, known)
  }

  /** Camera-space point to pixels of this grid. Returns the distance along the view axis. */
  project(x: number, y: number, z: number, out: number[]): number {
    const { camera } = this
    const d = -z
    out[0] = camera.cx + (camera.focal * x) / d
    out[1] = camera.cy - (camera.focal * y) / d
    return d
  }

  covers(px: number, py: number, margin = 3): boolean {
    return px > margin && py > margin && px < this.size - margin && py < this.size - margin
  }

  sample(p: Plane, px: number, py: number): number {
    return samplePlane(p, px, py)
  }

  /** Linear colour at a pixel of this grid, as sharp as the picture has it. */
  shown(px: number, py: number, out: Float32Array): void {
    const { size, data } = { size: this.source.size, data: this.source.image.data }
    const s = size / this.size
    const fx = Math.min(size - 1.001, Math.max(0, px * s - 0.5))
    const fy = Math.min(size - 1.001, Math.max(0, py * s - 0.5))
    const [x, y] = [fx | 0, fy | 0]
    const [tx, ty] = [fx - x, fy - y]
    const at = (y * size + x) * 4
    for (let c = 0; c < 3; c++) {
      const top = byteToLinear(data[at + c]) * (1 - tx) + byteToLinear(data[at + 4 + c]) * tx
      const low = byteToLinear(data[at + size * 4 + c]) * (1 - tx) + byteToLinear(data[at + size * 4 + 4 + c]) * tx
      out[c] = top + (low - top) * ty
    }
  }

  /** Value of the nearest pixel, for quantities that must not be blended across edges. */
  nearest(p: Plane, px: number, py: number): number {
    const { size } = this
    return p.data[Math.min(size - 1, Math.max(0, py | 0)) * size + Math.min(size - 1, Math.max(0, px | 0))]
  }
}

/** Share of hair at which a lock is still seen, and the widest one that is followed, as a share of the picture. */
const FAINT = 0.12
const NARROW = 1 / 32

/**
 * A loose lock gets thin and lets the background through long before it ends. `all` is the mask before threads were left out: row by
 * row below hair that is certain it is followed down, as long as it is narrow and nothing lies beside it.
 */
export function followLocks(mask: Plane, all: ArrayLike<number>): void {
  const { width, height, data } = mask
  for (let y = 1; y < height; y++)
    for (let x = 0; x < width; x++) {
      const row = y * width
      if (all[row + x] < FAINT) continue
      const from = x
      while (x < width && all[row + x] >= FAINT) x++
      if (x - from > width * NARROW) continue
      let above = false
      for (let u = Math.max(0, from - 1); u <= Math.min(width - 1, x) && !above; u++) above = data[row - width + u] > 0.5
      if (above) for (let u = from; u < x; u++) data[row + u] = Math.max(data[row + u], 0.55 + 0.45 * all[row + u])
    }
}
