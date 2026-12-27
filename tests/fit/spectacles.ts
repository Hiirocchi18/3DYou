/** Glasses of a known shape on the average head, and a camera that looks at them: what the networks and the photo would tell about them. */
import { averageShape, SKIN_VERTS } from '@/body/BodyModel'
import { eyeOf } from '@/body/eyes'
import { triangulate } from '@/core/mesh'
import type { Vec3 } from '@/core/vec'
import { onFront, type Front, type GlassesInput, type Shown } from '@/fit/glasses'
import { loadBody } from '../render/setup'

export const MM = 0.001
export const EARS = { l: [7570, 11983, 7580], r: [865, 5383, 875] }
export const BRIDGE = 132

/** How far inside of a box with round corners a place lies. */
const box = (u: number, v: number, [cu, cv, w, h, r]: number[]) => {
  const [x, y] = [Math.abs(u - cu * MM) - (w - r) * MM, Math.abs(v - cv * MM) - (h - r) * MM]
  return -(Math.hypot(Math.max(x, 0), Math.max(y, 0)) + Math.min(Math.max(x, y), 0) - r * MM)
}
export const LENS = [34, -6, 25, 19, 12]
export const RIM = 3.6
export const HALF = 68
/** The true shape: its lens and its outline, as distances from the edge, positive inside. */
export const lensAt = (u: number, v: number) => box(Math.abs(u), v, LENS)
export const outlineAt = (u: number, v: number) => Math.max(lensAt(u, v) + RIM * MM, box(u, v, [0, 3, 13, 2.4, 1]), box(Math.abs(u), v, [HALF - 6, 6, 6, 3.6, 1]))

/** Glasses without rims: the bright edge of the glass, and the bars that hold it. */
export const EDGE = 1
const bars = (u: number, v: number) => Math.max(box(u, v, [0, 2, 13, 0.8, 0.5]), box(Math.abs(u), v, [HALF - 6, 2, 6, 0.8, 0.5]))
const edgeAt = (u: number, v: number) => Math.max((EDGE / 2) * MM - Math.abs(lensAt(u, v)), bars(u, v))

/** With `shadow`, the arm throws one on the cheek, which the network takes for a part of the glasses. `fine` ones have no rims, and the network hardly sees them. With `glint`, light is mirrored in the middle of the upper edge. */
export async function wearing({ aside = 0, dark = true, shadow = false, fine = false, glint = false, tint = 'even' as 'even' | 'graded' | 'sky', front: placed = {} as Partial<Front> } = {}) {
  const model = await loadBody()
  const rest = model.shape(averageShape())
  const triangles = triangulate(model.quads.filter((_, i, all) => all.slice(i - (i % 4), i - (i % 4) + 4).every((v) => v < SKIN_VERTS)))
  const at = (v: number) => Array.from(rest.subarray(v * 3, v * 3 + 3)) as Vec3
  const eyes = { l: eyeOf(model, rest, 'l').centre as Vec3, r: eyeOf(model, rest, 'r').centre as Vec3 }
  const origin = [0, 1, 2].map((c) => (eyes.l[c] + eyes.r[c]) / 2) as Vec3
  const front: Front = { origin, depth: 30 * MM, shift: 0, roll: 0.01, tilt: 0.11, bend: 0.3, ...placed }

  // a camera a metre and a half away
  const [s, c] = [Math.sin(aside), Math.cos(aside)]
  const towards: Vec3 = [s, 0, c]
  const across: Vec3 = [c, 0, -s]
  const camera = origin.map((v, i) => v + towards[i] * 1.5)
  const focal = 1.5 * 2600
  const sight = (p: Vec3, out: { x: number; y: number }) => {
    const d = p.map((v, i) => v - camera[i])
    const depth = -(d[0] * towards[0] + d[1] * towards[1] + d[2] * towards[2])
    out.x = 500 + (focal * (d[0] * across[0] + d[2] * across[2])) / depth
    out.y = 500 - (focal * d[1]) / depth
    return 1
  }
  /** Where the sight through a pixel meets the front. */
  const meets = (x: number, y: number): [number, number] => {
    const way = [0, 1, 2].map((i) => ((x - 500) / focal) * across[i] - (i === 1 ? (y - 500) / focal : 0) - towards[i])
    let far = 1.5
    let [u, v] = [0, 0]
    for (let turn = 0; turn < 12; turn++) {
      const p = camera.map((o, i) => o + way[i] * far)
      const [dx, dy] = [p[0] - origin[0] - front.shift, p[1] - origin[1]]
      ;[u, v] = [dx * Math.cos(front.roll) + dy * Math.sin(front.roll), dy * Math.cos(front.roll) - dx * Math.sin(front.roll)]
      far += (p[2] - onFront(front, u, v)[2]) / -way[2]
    }
    return [u, v]
  }
  // the arm on the side of the camera is seen from outside
  const near = aside > 0 ? 1 : -1
  const hinge = onFront(front, near * (HALF - 1) * MM, 6 * MM)
  const ear = at(near > 0 ? EARS.l[0] : EARS.r[0])
  const [a, b] = [{ x: 0, y: 0 }, { x: 0, y: 0 }]
  sight(hinge, a)
  sight([ear[0] + near * 2 * MM, ear[1], ear[2]], b)
  const armAt = (x: number, y: number) => {
    if (Math.abs(aside) < 0.1) return -1
    const t = (x - a.x) / (b.x - a.x)
    return t < 0 || t > 1 ? -1 : 2.5 * 2.6 - Math.abs(y - (a.y + (b.y - a.y) * t))
  }
  const what = (x: number, y: number) => {
    const [u, v] = meets(x, y)
    if (fine) return edgeAt(u, v) > 0 ? 'edge' : lensAt(u, v) > 0 ? 'lens' : 'skin'
    if (lensAt(u, v) > 0) return 'lens'
    if (outlineAt(u, v) > 0 || armAt(x, y) > 0) return 'frame'
    return shadow && near * u > 50 * MM && v < 1 * MM && v > -14 * MM ? 'shadow' : 'skin'
  }
  const shown = (x: number, y: number, out: Shown) => {
    const here = what(x, y)
    out.glasses = here === 'frame' || (dark && here === 'lens') ? 0.95 : here === 'shadow' ? 0.75 : 0.03
    // it is sure of the bars, and guesses at a part of the edges
    if (here === 'edge') out.glasses = bars(...meets(x, y)) > 0 ? 0.95 : meets(x, y)[1] > 0 ? 0.6 : 0.05
    out.hair = 0
  }
  const colours = { frame: [0.05, 0.03, 0.02], edge: [0.75, 0.66, 0.6], lens: dark ? [0.012, 0.012, 0.016] : [0.48, 0.31, 0.23], skin: [0.5, 0.32, 0.24], shadow: [0.12, 0.07, 0.05] }
  const color = (x: number, y: number, out: number[]) => {
    const own = colours[what(x, y)]
    // no surface has only one colour
    const grain = 1 + 0.06 * Math.sin(x * 1.7) * Math.cos(y * 2.3)
    for (let i = 0; i < 3; i++) out[i] = own[i] * grain
    if (glint) {
      const [u, v] = meets(x, y).map((w) => w / MM)
      const top = LENS[1] + LENS[3]
      if (Math.abs(Math.abs(u) - LENS[0] + 3) < 9 && v < top - 0.5 && v > top - 4) for (let i = 0; i < 3; i++) out[i] = 0.45 * grain
    }
    if (tint === 'even' || what(x, y) !== 'lens') return
    // brown at the bottom, or the sky mirrored at the top
    const v = meets(x, y)[1] / MM
    const share = Math.min(1, Math.max(0, tint === 'graded' ? -v / 8 : (v + 2) / 6))
    for (let i = 0; i < 3; i++) out[i] += ((tint === 'graded' ? [0.25, 0.09, 0.05] : [0.3, 0.4, 0.5])[i] - out[i]) * share
  }
  const input: GlassesInput = { rest, triangles, eyes, ears: { l: EARS.l.map(at), r: EARS.r.map(at) }, sight, towards, shown, color, dark, fine }
  return { model, input, front, rest, at }
}
