/**
 * Where the brows are in a photo. The face network knows where they begin and which way they run, but it draws usual ones:
 * the arch and the tail of a real brow can be a centimetre away from its landmarks. The darkness of the photo tells the rest.
 */
import { gaussianBlur, luminance, morph, plane, samplePlane, type Plane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Cover } from '@/photo/covers'
import type { Detail, FaceResult } from '@/photo/types'
import { BROWS, fan, OVAL } from './rings'
import { average } from './texels'

/** Millimetres around the ring that are searched: above it, below it, beyond the tail, and towards the nose. */
const ABOVE = 9
const BELOW = 1.5
const TAIL = 5
const NOSE = 2.5
/** Away from the landmarks only what is this long in the direction of the brow belongs to it, and no shade or strand that crosses it. */
const LONG = 7
/** Brows are at least this much darker than the skin around them, as logs, and as this part of their usual darkness. */
const FAINT = 0.1
const PART = 0.33
const CLEAR = 0.6
/** Millimetres over which the skin beside a brow tells how light the skin below it is, and the thickest brow. */
const SKIN = 5
const THICK = 13
/** The log of darkness where there is no face. */
const NIGHT = -6

/** How much a pixel of the detail image shows of a brow, 0 to 1. `unit` is a millimetre in its pixels, `covered` tells what glasses hide. */
export function browsOf(face: FaceResult | null, detail: Detail, unit: number, covered: Cover | null = null): (x: number, y: number) => number {
  if (!face) return () => 0
  const at = (id: number) => [(face.points[id * 3] - detail.x) * detail.scale, (face.points[id * 3 + 1] - detail.y) * detail.scale]
  const both = BROWS.map((ring) => browOf(ring.map(at), OVAL.map(at), detail.image, unit, covered))
  return (x, y) => Math.max(both[0](x, y), both[1](x, y)) * (1 - (covered?.(x, y) ?? 0))
}

function browOf(ring: number[][], oval: number[][], image: Detail['image'], unit: number, covered: Cover | null): (x: number, y: number) => number {
  const step = Math.max(1, unit * 0.35)
  const mm = unit / step
  const margin = (TAIL + SKIN) * unit
  const [left, top] = [0, 1].map((c) => Math.floor(ring.reduce((s, p) => Math.min(s, p[c]), Infinity) - margin))
  const [right, low] = [0, 1].map((c) => Math.ceil(ring.reduce((s, p) => Math.max(s, p[c]), -Infinity) + margin))
  const [w, h] = [Math.max(1, Math.ceil((right - left) / step)), Math.max(1, Math.ceil((low - top) / step))]
  const cells = ring.map(([x, y]) => [(x - left) / step, (y - top) / step])
  const [core, face] = [plane(w, h), plane(w, h)]
  fan(cells, 1, core)
  fan(oval.map(([x, y]) => [(x - left) / step, (y - top) / step]), 1.01, face)

  // lightness, and the part of the photo that can show this brow: 1 where the skin around it is looked at, 2 where hair is
  const level = plane(w, h, NIGHT)
  const region = new Uint8Array(w * h)
  const rgb = new Float32Array(3)
  const { axis, inside, beside } = around(cells, mm)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [px, py] = [left + (x + 0.5) * step, top + (y + 0.5) * step]
      const i = y * w + x
      if (px < 0 || py < 0 || px >= image.width || py >= image.height || !face.data[i] || (covered && covered(px, py) > 0.3)) continue
      average(image, px, py, step, rgb)
      level.data[i] = Math.log(luminance(rgb[0], rgb[1], rgb[2]) + 0.004)
      region[i] = core.data[i] || inside(x + 0.5, y + 0.5) ? 2 : 1
    }

  // the skin without the brow, from what is beside it. Darker things count less, round by round
  let skin = level.data
  const weight = plane(w, h)
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < region.length; i++) {
      const off = level.data[i] - skin[i]
      weight.data[i] = region[i] ? (core.data[i] ? 0.05 : 1) / (round ? 1 + (off / (off < 0 ? 0.12 : 0.35)) ** 4 : 1) : 0
    }
    const count = gaussianBlur(weight, SKIN * mm).data
    skin = gaussianBlur({ ...level, data: level.data.map((v, i) => v * weight.data[i]) }, SKIN * mm).data.map((v, i) => v / Math.max(1e-6, count[i]))
  }
  // where a whole side of the face is in the shade, a brow is only what is darker than the lightest skin close to it
  const close = morph(morph(level, (THICK / 2) * mm), (-THICK / 2) * mm).data
  const dark = level.data.map((v, i) => (region[i] === 2 ? Math.min(skin[i], close[i]) - v : 0))
  const there = Array.from(dark.filter((_, i) => core.data[i])).sort((a, b) => b - a)
  const part = (share: number) => there[Math.floor(there.length * share)] ?? 0
  // a high arch leaves most of the ring empty, but what lies in it is clearly dark
  const usual = part(0.25) < FAINT * 2 && part(0.12) > CLEAR ? part(0.12) : part(0.25)
  const soft = Math.max(0.7, 0.7 * mm)
  const mask = plane(w, h)
  if (usual < FAINT * 2) mask.data.set(core.data)
  else {
    // from the darkest places within the ring to everything dark that hangs together with them
    const least = Math.max(FAINT, usual * PART)
    let front: Plane = { ...core, data: dark.map((v, i) => (core.data[i] && v > usual * 0.7 ? 1 : 0)) }
    for (let left = 200; left > 0; left--) {
      const next = morph(front, 1.5)
      let more = 0
      for (let i = 0; i < next.data.length; i++) {
        if (front.data[i] || !next.data[i]) continue
        if (dark[i] > least) more++
        else next.data[i] = 0
      }
      front = next
      if (!more) break
    }
    const run = (i: number, turn: number) => {
      let n = 0
      while (n < LONG * mm) {
        const [x, y] = [Math.round((i % w) + axis[0] * turn * (n + 1)), Math.round(((i / w) | 0) + axis[1] * turn * (n + 1))]
        if (x < 0 || y < 0 || x >= w || y >= h || !front.data[y * w + x]) break
        n++
      }
      return n
    }
    for (let i = 0; i < mask.data.length; i++) {
      if (!front.data[i] || (beside((i % w) + 0.5, ((i / w) | 0) + 0.5) && run(i, 1) + run(i, -1) + 1 < LONG * mm)) continue
      mask.data[i] = smoothstep(least * 0.8, least * 1.5, dark[i])
    }
    // a mole or a crease is no brow
    const size = (of: Plane) => of.data.reduce((sum, v) => sum + v, 0)
    if (size(mask) < size(core) * 0.3) mask.data.set(core.data)
  }
  const out = gaussianBlur(morph(mask, soft * 0.6), soft)
  return (x, y) => {
    const [u, v] = [(x - left) / step, (y - top) / step]
    return u < 0 || v < 0 || u >= w || v >= h ? 0 : clamp(samplePlane(out, u, v), 0, 1)
  }
}

/** The direction of a brow, which cells can show hair of it, and which of them are away from its landmarks. `mm` cells to a millimetre. */
function around(ring: number[][], mm: number): { axis: number[]; inside: (x: number, y: number) => boolean; beside: (x: number, y: number) => boolean } {
  const half = ring.length / 2
  // both borders from the nose to the temple
  const upper = ring.slice(0, half).reverse()
  const lower = ring.slice(half)
  const middle = (points: number[][]) => [0, 1].map((c) => points.reduce((s, p) => s + p[c], 0) / points.length)
  const [start, end] = [middle([upper[0], lower[0]]), middle([upper[half - 1], lower[half - 1]])]
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1
  const axis = [(end[0] - start[0]) / length, (end[1] - start[1]) / length]
  const [a, b] = [middle(upper), middle(lower)]
  // towards the forehead
  const up = (a[0] - b[0]) * -axis[1] + (a[1] - b[1]) * axis[0] > 0 ? [-axis[1], axis[0]] : [axis[1], -axis[0]]
  const flat = (points: number[][]) => points.map(([x, y]) => [(x - start[0]) * axis[0] + (y - start[1]) * axis[1], (x - start[0]) * up[0] + (y - start[1]) * up[1]])
  const [high, low] = [flat(upper), flat(lower)]
  const heightAt = (line: number[][], u: number) => {
    let i = 0
    while (i < line.length - 2 && u > line[i + 1][0]) i++
    const [[u0, v0], [u1, v1]] = [line[i], line[i + 1]]
    return v0 + (v1 - v0) * clamp((u - u0) / (u1 - u0 || 1), 0, 1)
  }
  const at = (x: number, y: number) => [(x - start[0]) * axis[0] + (y - start[1]) * axis[1], (x - start[0]) * up[0] + (y - start[1]) * up[1]]
  return {
    axis,
    inside: (x, y) => {
      const [u, v] = at(x, y)
      if (u < -NOSE * mm || u > length + TAIL * mm) return false
      // arches rise towards the temple, while next to the nose lines of frowning go up
      const rise = 2 + (ABOVE - 2) * smoothstep(0.1, 0.45, u / length)
      return v < heightAt(high, u) + rise * mm && v > heightAt(low, u) - BELOW * mm
    },
    beside: (x, y) => {
      const [u, v] = at(x, y)
      return u > length + mm || v > heightAt(high, u) + mm
    },
  }
}
