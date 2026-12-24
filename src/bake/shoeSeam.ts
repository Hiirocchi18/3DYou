/**
 * Where the sole ends on the outside of a shoe. Its outline says how high the foot stands and nothing about that line,
 * which can lie lower or higher. Leather and rubber differ in colour, so along the right line the photo has a step.
 */
import type { Rig } from '@/body/skeleton'
import { skinPositions, vertexNormals } from '@/core/mesh'
import { projectPoints, renderDepth } from '@/core/raster'
import type { FeetFit } from '@/fit/feet'
import { facesOf, seamOf, shapeShoe, type ShoePlan } from '@/fit/shoe'
import { lastOf, shoeSkin, toRest } from '@/fit/shoePose'
import { shareAt, type ShoePhoto } from './shoeSkin'
import { EPS } from './texels'

const COLUMNS = 96
/** Heights in millimetres that are looked at, and how many of them on each side of the line. */
const HIGH = 60
const BAND = 7
const HEELS = [0.012, 0.05] as const
const FRONTS = [0.01, 0.036] as const
/** Least step along the line, as a log. */
const STEP = 0.35

export function findSeam({ plan, feet }: FeetFit, rig: Rig, matrices: ArrayLike<number>, photo: ShoePhoto): ShoePlan['seam'] {
  if (plan.block > 0.5) return undefined
  const { shot } = photo
  const lines: { z: number; colors: Float32Array; seen: Uint8Array }[] = []
  let stand = null as ReturnType<typeof shapeShoe>['stand'] | null
  const made = (['l', 'r'] as const).flatMap((side) => {
    const found = feet[side]
    if (!found) return []
    const last = lastOf(rig, plan, found.form)
    const shape = shapeShoe({ ...plan, seam: { heel: HEELS[0] - 0.004, front: FRONTS[0] - 0.004 } }, found.form, { columns: COLUMNS, upper: 40 })
    stand = shape.stand
    return shape.sheets.filter((s) => s.id === 'upper' || s.id === 'wall').map((s) => {
      const skin = shoeSkin(last, s.points)
      const posed = skinPositions(toRest(last, s.points, skin), skin.bones, skin.weights, matrices)
      return { ...s, posed, flat: projectPoints(shot.camera, posed), faces: facesOf(s, 0, (s.id === 'upper') === (side === 'l')) }
    })
  })
  if (!stand) return undefined
  // coarse depth of everything, because shoes hide each other
  const coarse = Math.max(1, Math.round(shot.camera.height / 1200))
  const [w, h] = [Math.ceil(shot.camera.width / coarse), Math.ceil(shot.camera.height / coarse)]
  const all: number[] = []
  const faces: number[] = []
  for (const { flat, faces: own } of made) {
    const first = all.length / 3
    for (let i = 0; i < flat.length; i += 3) all.push(flat[i] / coarse, flat[i + 1] / coarse, flat[i + 2])
    for (const f of own) faces.push(first + f)
  }
  const { inverse } = renderDepth(Float32Array.from(all), faces, w, h)
  const at = new Float64Array(3)
  const rgb = [0, 0, 0]
  for (const { id, columns, rows, points, posed } of made) {
    if (id !== 'upper') continue
    const W = columns + 1
    for (let c = 0; c < columns; c++) {
      const line = { z: points[c * 3 + 2], colors: new Float32Array(HIGH * 3), seen: new Uint8Array(HIGH) }
      let r = 0
      for (let mm = 0; mm < HIGH; mm++) {
        const y = mm / 1000
        while (r < rows - 1 && points[((r + 1) * W + c) * 3 + 1] < y) r++
        const [a, b] = [(r * W + c) * 3, ((r + 1) * W + c) * 3]
        const t = (y - points[a + 1]) / Math.max(1e-5, points[b + 1] - points[a + 1])
        if (t < -0.2 || t > 1) continue
        shot.place(posed[a] + (posed[b] - posed[a]) * t, posed[a + 1] + (posed[b + 1] - posed[a + 1]) * t, posed[a + 2] + (posed[b + 2] - posed[a + 2]) * t, at)
        const [x, v] = [Math.floor(at[0] / coarse), Math.floor(at[1] / coarse)]
        if (x < 0 || v < 0 || x >= w || v >= h || 1 / at[2] - 1 / Math.max(1e-6, inverse.data[v * w + x]) > 0.012 || shareAt(photo, at[0], at[1]) < 0.7) continue
        shot.color(at[0], at[1], rgb)
        for (let k = 0; k < 3; k++) line.colors[mm * 3 + k] = Math.log(rgb[k] + 4 * EPS)
        line.seen[mm] = 1
      }
      lines.push(line)
    }
  }
  const score = (seam: { heel: number; front: number }): { step: number; count: number } => {
    const sum = [0, 0, 0]
    let count = 0
    for (const { z, colors, seen } of lines) {
      const y = Math.round(seamOf(seam, stand!, z) * 1000)
      const mean = [0, 0, 0]
      let [above, below] = [0, 0]
      for (let d = 1; d <= BAND; d++) {
        if (y + d < HIGH) above += seen[y + d]
        if (y - d >= 0) below += seen[y - d]
      }
      if (above < BAND - 1 || below < BAND - 2) continue
      for (let d = 1; d <= BAND; d++)
        for (let k = 0; k < 3; k++) mean[k] += (seen[y + d] ? colors[(y + d) * 3 + k] / above : 0) - (y - d >= 0 && seen[y - d] ? colors[(y - d) * 3 + k] / below : 0)
      count++
      for (let k = 0; k < 3; k++) sum[k] += mean[k]
    }
    return { step: count ? Math.hypot(...sum) / Math.sqrt(3) / count : 0, count }
  }
  const tried: { seam: { heel: number; front: number }; step: number; count: number }[] = []
  for (let heel = HEELS[0]; heel <= HEELS[1]; heel += 0.002) for (let front = FRONTS[0]; front <= FRONTS[1]; front += 0.002) tried.push({ seam: { heel, front }, ...score({ heel, front }) })
  const most = Math.max(...tried.map((t) => t.count))
  if (most < 12) return undefined
  const now = score(plan)
  const far = ({ heel, front }: { heel: number; front: number }) => ((heel - plan.heel) / 0.03) ** 2 + ((front - plan.front) / 0.02) ** 2
  const best = tried.filter((t) => t.count > 0.7 * most).reduce((a, b) => (b.step - 0.1 * far(b.seam) > a.step - 0.1 * far(a.seam) ? b : a))
  return best.step > STEP && best.step > 1.25 * now.step ? best.seam : undefined
}

/** Height of the air under the arch, and shares of the length between which the heel stands and the arch begins. */
const AIR = 0.012
const HEEL = [0.08, 0.25] as const
const ARCH = [0.3, 0.46] as const

/** Low heels are too small for the outline of a whole shoe to tell, but between heel and ball one sees the ground through the sole. */
export function findStep({ plan, feet }: FeetFit, rig: Rig, matrices: ArrayLike<number>, photo: ShoePhoto): number | undefined {
  if (plan.block > 0.5) return undefined
  const at = new Float64Array(3)
  const kinds = new Float32Array(4)
  let step: number | undefined
  for (const side of ['l', 'r'] as const) {
    const found = feet[side]
    if (!found) continue
    const last = lastOf(rig, plan, found.form)
    const { sheets, stand } = shapeShoe({ ...plan, step: 0 }, found.form, { columns: COLUMNS, upper: 14 })
    const wall = sheets.find((s) => s.id === 'wall')
    if (!wall) continue
    const { points, columns, rows } = wall
    const skin = shoeSkin(last, points)
    const posed = skinPositions(toRest(last, points, skin), skin.bones, skin.weights, matrices)
    const normals = vertexNormals(posed, facesOf(wall, 0, side === 'r'))
    /** Mean share of shoe a centimetre above the ground, or less than nothing when too little is seen. */
    const solid = (from: number, to: number, high: number) => {
      let [sum, count] = [0, 0]
      for (let c = 0; c < columns; c++) {
        const [top, low] = [(3 * (columns + 1) + c) * 3, (rows * (columns + 1) + c) * 3]
        const z = points[top + 2] / stand.length
        const p = [0, 1, 2].map((k) => posed[top + k])
        if (z < from || z > to || -p.reduce((s, v, k) => s + v * normals[top + k], 0) < 0.25 * Math.hypot(...p)) continue
        const t = (high - points[low + 1]) / Math.max(1e-4, points[top + 1] - points[low + 1])
        const [x, y, d] = [0, 1, 2].map((k) => posed[low + k] + (posed[top + k] - posed[low + k]) * t)
        photo.shot.place(x, y, d, at)
        sum += Math.max(photo.shot.material(at[0], at[1], kinds), shareAt(photo, at[0], at[1]))
        count++
      }
      return count < 4 ? -1 : sum / count
    }
    const arch = solid(...ARCH, 0.007)
    if (arch >= 0 && arch < 0.45 && solid(...HEEL, 0.007) > 0.8 && solid(...ARCH, 0.018) > 0.8) return AIR
    if (arch > 0.8) step = 0
  }
  return step
}
