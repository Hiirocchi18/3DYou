/**
 * Lips and teeth. The photo shows a single moment of a mouth, but the avatar needs all of it: lips that touch when they are
 * closed, a face at rest whose lips are closed even if the person laughs, and teeth that stand where they were seen.
 */
import { SKIN_VERTS, type BodyModel, type Expression } from '@/body/BodyModel'
import { lipGaps, lipsOf, LOWER_ROW, teethOf, TONGUE, UPPER_ROW } from '@/body/mouth'
import type { FaceUnit } from '@/body/sliders'
import { clamp, smoothstep, solveBoxed } from '@/core/linalg'
import { skinPositions } from '@/core/mesh'
import { projectPoints, type PhotoCamera } from '@/core/raster'
import type { MouthLook } from '@/photo/teeth'
import type { FaceResult } from '@/photo/types'

/** The back of the upper lip in the middle. */
const BACK = 554
/** From which heights lips at rest have to look closed when the units close them, as tangents. */
const SIDES = [-0.45, -0.2, 0, 0.2, 0.45]
/** Metres by which closed lips press on each other. */
const PRESSED = 0.00015
/** How much a place where they press too hard counts against one where they are open. */
const PRESSING = 0.35
/** Metres by which the upper lip may hang in front of the lower one. */
const OVERHANG = 0.0025
/** Upper teeth end this far below the line between closed lips, and overlap the lower ones by as much. */
const SHOWN = 0.0028
/** Where nothing can be seen between parted lips, the upper teeth end this far below the upper one, but at most at this share of the opening. */
const HIDDEN = [0.002, 0.15]
/** Lower teeth that nobody sees lie so far below the edge of the lower lip. To get there they move by as much themselves, and the jaw does the rest. */
const BELOW = 0.001
const SLACK = 0.0025
/** Teeth stand in the skull. They are at most this far from where the nose says. */
const LOOSE = 0.006
/** Units that part or close the lips, and how readily each of them changes to have the lips closed at rest. */
const UNITS: [FaceUnit, number][] = [
  ['jawOpen', 0.6], ['mouthLowerDownLeft', 0.45], ['mouthLowerDownRight', 0.45], ['mouthUpperUpLeft', 0.25], ['mouthUpperUpRight', 0.25],
  ['mouthShrugLower', 0.25], ['mouthShrugUpper', 0.25], ['mouthPressLeft', 0.25], ['mouthPressRight', 0.25],
]
const PARTING: FaceUnit[] = ['jawOpen', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthUpperUpLeft', 'mouthUpperUpRight', 'mouthFunnel']

const height = (p: ArrayLike<number>, v: number) => p[v * 3 + 1]
const lowest = (p: ArrayLike<number>, list: number[]) => list.reduce((y, v) => Math.min(y, height(p, v)), Infinity)
const highest = (p: ArrayLike<number>, list: number[]) => list.reduce((y, v) => Math.max(y, height(p, v)), -Infinity)

/** Lines between the lips in the middle of the mouth: the edge of the upper lip and that of the lower one. */
function middleOf(model: BodyModel, positions: ArrayLike<number>): [number, number] {
  const { columns } = lipsOf(model)
  const middle = columns.length >> 1
  const part = columns.slice(middle - 1, middle + 2)
  return [part.reduce((sum, c) => sum + lowest(positions, c.upper), 0) / part.length, part.reduce((sum, c) => sum + highest(positions, c.lower), 0) / part.length]
}

/** An expression whose lips are closed, for a face that has them closed at rest. */
export function shut(expression: Expression): Expression {
  const out = { ...expression }
  for (const unit of PARTING) delete out[unit]
  return out
}

/** Closes the lips where a face with these `offsets` would leave a slit between them. `place` turns offsets into the vertices to look at. */
function close(model: BodyModel, offsets: Float32Array, place: (offsets: Float32Array) => Float32Array, most = Infinity): void {
  const { columns, side, column, share } = lipsOf(model)
  /** Moves both lips: the upper one down and the lower one up by a half each, and the lower one forward more than the upper one back. */
  const move = (up: number[], ahead: number[]) => {
    for (let v = 0; v < SKIN_VERTS; v++) {
      if (!side[v]) continue
      offsets[v * 3 + 1] -= (side[v] * up[column[v]] * share[v]) / 2
      offsets[v * 3 + 2] += (side[v] < 0 ? 0.6 : -0.4) * ahead[column[v]] * share[v]
    }
  }
  /** The smallest even curve that is nowhere below the values. */
  const cover = (values: number[]) => {
    const out = [...values]
    for (let round = 0; round < 12; round++) for (let i = 0; i < out.length; i++) out[i] = Math.max(values[i], ((out[i - 1] ?? 0) + (out[i + 1] ?? 0)) / 2 - 0.0004)
    return out
  }
  const none = columns.map(() => 0)
  const p = place(offsets)
  // towards the corners the upper lip can hang so far in front of the lower one that somebody sees under it
  const over = columns.map(({ upper, lower }) => {
    const [edge, rim] = [upper.slice(1, 4).reduce((a, v) => (height(p, v) < height(p, a) ? v : a)), lower.slice(0, 3).reduce((a, v) => (height(p, v) > height(p, a) + 0.0003 ? v : a))]
    return Math.max(0, p[edge * 3 + 2] - p[rim * 3 + 2] - OVERHANG)
  })
  move(none, cover(over))
  for (let round = 0; round < 3; round++) {
    const gaps = lipGaps(model, place(offsets)).map((g) => clamp(g + PRESSED, 0, most))
    if (Math.max(...gaps) < 0.0001) break
    move(cover(gaps), none)
  }
}

/** Landmarks of the inner edges of both lips, from the right corner to the left one. */
const EDGES = { upper: [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], lower: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308] }
/** Openings between these heights in pixels are measured more and more exactly. */
const MEASURED = [3, 7]
/** The surface step leaves the edges of the lips at most this far from where they are, in metres. */
const ASTRAY = 0.004

export interface PartedInput {
  model: BodyModel
  /** Base vertices at rest without expression, as the controls make them. */
  rest: Float32Array
  /** Offsets on all base vertices at rest. Will be changed. */
  residual: Float32Array
  expression: Expression
  face: FaceResult
  camera: PhotoCamera
  matrices: Float32Array
  /** The head bone's place among the matrices. */
  head: number
  look: MouthLook
}

/**
 * Brings the edges of parted lips to where the photo shows them. What a face is made of never opens a mouth all the way,
 * and the millimetre or two that are missing are a quarter of a smile.
 */
export function partLips({ model, rest, residual, expression, face: { points }, camera, matrices, head, look }: PartedInput): void {
  const { columns, side, column, share } = lipsOf(model)
  const trust = smoothstep(MEASURED[0], MEASURED[1], look.gap)
  if (!trust) return
  const lines = { upper: EDGES.upper.map((id) => [points[id * 3], points[id * 3 + 1]]), lower: EDGES.lower.map((id) => [points[id * 3], points[id * 3 + 1]]) }
  const step = 0.001
  const up = [0, 1, 2].map((c) => matrices[head * 16 + 4 + c] * step)
  for (let round = 0; round < 4; round++) {
    const posed = skinPositions(model.express(rest.map((v, i) => v + residual[i]), expression), model.skinBones, model.skinWeights, matrices)
    /** How far the edge has to go up along the face to meet the line, in metres. */
    const missing = (list: number[], line: number[][], sign: number): number | null => {
      const seen = projectPoints(camera, Float32Array.from(list.flatMap((v) => [0, 1, 2, 3, 4, 5].map((c) => posed[v * 3 + (c % 3)] + (c > 2 ? up[c - 3] : 0)))))
      let best: { x: number; y: number; dx: number; dy: number; height: number } | null = null
      for (let i = 0; i < list.length; i++) {
        const [x, y] = [seen[i * 6], seen[i * 6 + 1]]
        const [dx, dy] = [seen[i * 6 + 3] - x, seen[i * 6 + 4] - y]
        const height = (sign * (x * dx + y * dy)) / Math.hypot(dx, dy)
        if (!best || height < best.height) best = { x, y, dx, dy, height }
      }
      const { x, y, dx, dy } = best!
      let found: number | null = null
      for (let i = 1; i < line.length; i++) {
        const [ax, ay, bx, by] = [...line[i - 1], ...line[i]]
        const across = dx * (by - ay) - dy * (bx - ax)
        if (Math.abs(across) < 1e-9) continue
        const along = (dx * (y - ay) - dy * (x - ax)) / across
        if (along < 0 || along > 1) continue
        const far = ((ax - x) * (by - ay) - (ay - y) * (bx - ax)) / across
        if (found === null || Math.abs(far) < Math.abs(found)) found = far
      }
      return found === null ? null : found * step
    }
    const shifts = (['upper', 'lower'] as const).map((lip) => {
      const all = columns.map((c) => missing(c[lip], lines[lip], lip === 'upper' ? 1 : -1))
      return all.map((v, i) => {
        const beside = [all[i - 1], v, v, all[i + 1]].filter((d) => d !== null && d !== undefined)
        return beside.length ? clamp(beside.reduce((sum, d) => sum + d, 0) / beside.length, -ASTRAY, ASTRAY) * trust : 0
      })
    })
    for (let v = 0; v < SKIN_VERTS; v++) if (side[v]) residual[v * 3 + 1] += shifts[side[v] > 0 ? 0 : 1][column[v]] * share[v]
    if (Math.max(...shifts.flat().map(Math.abs)) < 0.0002) break
  }
}

export interface MouthInput {
  model: BodyModel
  /** Base vertices at rest without expression, as the controls make them. */
  rest: Float32Array
  /** Offsets on all base vertices at rest. Will be changed. */
  residual: Float32Array
  /** Expression in the photo. */
  expression: Expression
  /** What the photo shows between the lips, or null if they are closed. */
  look: MouthLook | null
  /** The vertex at the base of the nose. */
  nose: number
  /** How steeply the camera looks up at the mouth, as a tangent: what lies further back looks lower by this much per metre. */
  tilt?: number
}

/** Returns the expression of the photo, which looks the same as before, but leaves a face with closed lips when it goes. */
export function settleMouth({ model, rest, residual, expression, look, nose, ...input }: MouthInput): Expression {
  const { columns } = lipsOf(model)
  const next: Expression = { ...expression }
  const sum = (a: Float32Array, b: Float32Array) => a.map((v, i) => v + b[i])
  const plus = (offsets: Float32Array) => sum(rest, offsets)
  if (!look) close(model, residual, (offsets) => model.express(plus(offsets), expression))
  const photo = model.express(sum(rest, residual), expression)
  // Teeth stand behind the edges of the lips, so a camera below the mouth sees more of the upper ones than their height
  // tells. What is compared with the photo is therefore how high things look, against the lower lip
  const tilt = look ? (input.tilt ?? 0) : 0
  const front = photo[columns[columns.length >> 1].lower[2] * 3 + 2]
  const lift = (z: number) => tilt * (z - front)
  const [upperLip, lowerLip] = middleOf(model, photo.map((p, i) => (i % 3 === 1 ? p + lift(photo[i + 1]) : p)))
  const gap = Math.max(0, upperLip - lowerLip)

  // --- teeth ---
  const usual = teethOf(rest)
  const { size } = usual
  const placed = teethOf(sum(rest, residual))
  const [upperLift, lowerLift] = [lift(placed.upper.front), lift(placed.lower.front)]
  const wanted = (look ? upperLip - (look.upper ? look.upper * gap : Math.min(HIDDEN[0], HIDDEN[1] * gap)) : (upperLip + lowerLip) / 2 - SHOWN * size) - upperLift
  const held = residual[nose * 3 + 1]
  const upperShift = clamp(wanted - usual.upper.edge, held - LOOSE, held + LOOSE)
  const upperEdge = usual.upper.edge + upperShift
  const closedLower = upperEdge + SHOWN * size
  const wide = model.express(rest.slice(), { jawOpen: 1 })
  /** How far an open jaw takes the lower teeth down, as it looks. */
  const drop = height(rest, LOWER_ROW.edge) - height(wide, LOWER_ROW.edge) + tilt * (rest[LOWER_ROW.edge * 3 + 2] - wide[LOWER_ROW.edge * 3 + 2])
  // lower teeth tell how far the jaw is open. Otherwise the lips do
  const jaw = look?.lower ? clamp((closedLower + lowerLift - (lowerLip + look.lower * gap)) / drop, 0, 1) : null
  /** How far the lower teeth have to go down where the photo shows only the dark below the upper ones, or below the upper lip. */
  const hide = look && !look.lower && upperEdge + upperLift > lowerLip + BELOW ? closedLower + lowerLift - (lowerLip - BELOW) : 0

  // --- a face at rest with closed lips ---
  const amounts = Float64Array.from(UNITS, ([unit]) => expression[unit] ?? 0)
  const lower = Float64Array.from(amounts, () => 0)
  // lips that are closed in the photo are only pressed less at rest
  const upper = Float64Array.from(amounts, (v) => (look ? 1 : v))
  if (jaw !== null) amounts[0] = lower[0] = upper[0] = jaw
  // teeth that are apart and out of sight are so because the jaw hangs a little
  else if (hide > SLACK) amounts[0] = Math.max(amounts[0], (lower[0] = clamp((hide - SLACK) / drop, 0, 1)))
  const now = amounts.slice()
  const relaxed = (values: Float64Array) => {
    const p = photo.slice()
    const back: Expression = { ...expression }
    UNITS.forEach(([unit], k) => (back[unit] = values[k]))
    return model.express(p, back, -1)
  }
  const inner = columns.map((_, i) => i).slice(1, -1)
  for (let round = 0; round < 6; round++) {
    const at = lipGaps(model, relaxed(now), SIDES)
    const a = new Float64Array(inner.length * UNITS.length)
    const b = new Float64Array(inner.length)
    // lips may press on each other in one place to be closed in another
    const weights = inner.map((c) => (at[c] > -PRESSED ? 1 : PRESSING) / 0.0005)
    UNITS.forEach((_, k) => {
      const step = now[k] > 0.5 ? -0.08 : 0.08
      const moved = lipGaps(model, relaxed(now.map((v, i) => (i === k ? v + step : v))), SIDES)
      inner.forEach((c, r) => (a[r * UNITS.length + k] = ((moved[c] - at[c]) / step) * weights[r]))
    })
    inner.forEach((c, r) => {
      b[r] = -(at[c] + PRESSED) * weights[r]
      for (let k = 0; k < UNITS.length; k++) b[r] += a[r * UNITS.length + k] * now[k]
    })
    now.set(solveBoxed({ a, b, rows: inner.length, cols: UNITS.length, ridge: Float64Array.from(UNITS, ([, soft]) => 1 / soft ** 2), prior: amounts, lower, upper, sweeps: 60 }))
  }
  UNITS.forEach(([unit], k) => {
    if (now[k] > 0.005) next[unit] = now[k]
    else delete next[unit]
  })
  const neutral = model.express(photo.slice(), next, -1)
  for (let i = 0; i < SKIN_VERTS * 3; i++) residual[i] = neutral[i] - rest[i]
  // what is left is a matter of tenths of a millimetre
  close(model, residual, plus, look ? 0.002 : 0.003)

  // --- where the teeth go ---
  let lowerShift = closedLower - usual.lower.edge
  // they were not seen: the lower lip hides them
  const above = hide - drop * (next.jawOpen ?? 0)
  if (hide && above > 0) lowerShift -= Math.min(LOOSE, above)
  const aside = residual[nose * 3]
  for (const [{ from, to }, shift] of [[TONGUE, Math.min(lowerShift, held)], [LOWER_ROW, lowerShift], [UPPER_ROW, upperShift]] as const) for (let v = from; v < to; v++) residual.set([aside, shift, residual[BACK * 3 + 2]], v * 3)
  return next
}
