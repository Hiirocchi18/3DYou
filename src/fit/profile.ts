/**
 * Keeps lips at a depth that a face can have. A photo hardly tells how far they stand out towards the camera: they are a few
 * millimetres of surface around a dark line, and lipstick, shade or a mouth that is a little open lead the measured surface
 * astray. Seen from the side such lips would be a beak. Skin around the mouth tells much better, so the lips stay close to what
 * it says. They only move along the line of sight, so in the photo everything stays where it is.
 */
import { averageShape, SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { smoothstep } from '@/core/linalg'
import type { Edges } from './edges'
import { spreadValues } from './register'

/** Landmarks where the red of the lips meets the skin, from the right corner of the mouth below the lower lip and back. */
const RING = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
/** Metres by which lips may stand out more or less than the skin around them says. */
const MOST = 0.001
/** Metres from the lips within which skin follows them, and from where it tells how far out they are. */
const [NEAR, AROUND] = [0.002, 0.012]
/** How far one place speaks for the next, in metres. */
const LENGTH = 0.01

const DISTANCES = new WeakMap<BodyModel, Float32Array>()

/** Metres from each vertex of the skin to the red of the lips, in the average body. */
function fromLips(model: BodyModel): Float32Array {
  const known = DISTANCES.get(model)
  if (known) return known
  const rest = model.shape(averageShape()).slice()
  const marks = model.faceLandmarks(rest)
  const ring = RING.map((id) => [marks[id * 3], marks[id * 3 + 1], marks[id * 3 + 2]])
  const out = new Float32Array(SKIN_VERTS).fill(Infinity)
  for (let v = 0; v < SKIN_VERTS; v++) {
    const p = [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]]
    if (Math.hypot(p[0] - ring[0][0], p[1] - ring[0][1], p[2] - ring[0][2]) > 0.12) continue
    let inside = false
    let best = Infinity
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
      const along = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * along[0] + (p[1] - a[1]) * along[1] + (p[2] - a[2]) * along[2]) / (along[0] ** 2 + along[1] ** 2 + along[2] ** 2)))
      best = Math.min(best, Math.hypot(p[0] - a[0] - along[0] * t, p[1] - a[1] - along[1] * t, p[2] - a[2] - along[2] * t))
    })
    out[v] = inside ? 0 : best
  }
  DISTANCES.set(model, out)
  return out
}

/**
 * `start` holds the vertices of the skin as the camera sees them, `offset` how the photo moved them, which is changed. `inner`
 * names the vertex outside that a hidden one goes along with, see innerSkin().
 */
export function keepLips(model: BodyModel, edges: Edges, inner: Int32Array, start: ArrayLike<number>, offset: Float32Array): void {
  const far = fromLips(model)
  const away = new Float32Array(SKIN_VERTS)
  const known = new Float32Array(SKIN_VERTS)
  const length = (v: number) => Math.hypot(start[v * 3], start[v * 3 + 1], start[v * 3 + 2])
  for (let v = 0; v < SKIN_VERTS; v++) {
    away[v] = (offset[v * 3] * start[v * 3] + offset[v * 3 + 1] * start[v * 3 + 1] + offset[v * 3 + 2] * start[v * 3 + 2]) / length(v)
    if (inner[v] < 0) known[v] = edges.area[v] * smoothstep(NEAR, AROUND, far[v])
  }
  const around = spreadValues(edges, away, known, LENGTH)
  const change = new Float32Array(SKIN_VERTS)
  for (let v = 0; v < SKIN_VERTS; v++) {
    if (inner[v] >= 0 || far[v] >= AROUND) continue
    const more = away[v] - around[v]
    change[v] = (MOST * Math.tanh(more / MOST) - more) * (1 - smoothstep(NEAR, AROUND, far[v]))
  }
  for (let v = 0; v < SKIN_VERTS; v++) {
    const by = inner[v] >= 0 ? change[inner[v]] : change[v]
    if (by) for (let c = 0; c < 3; c++) offset[v * 3 + c] += (by * start[v * 3 + c]) / length(v)
  }
}
