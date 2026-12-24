/**
 * Lips and teeth. The photo shows a single moment of a mouth, but the avatar needs all of it: lips that touch when they are
 * closed, a face at rest whose lips are closed even if the person laughs, and teeth that stand where they were seen.
 */
import { SKIN_VERTS, type BodyModel, type Expression } from '@/body/BodyModel'
import { lipGaps, lipsOf, LOWER_ROW, teethAt, toothSize, TONGUE, UPPER_ROW } from '@/body/mouth'
import type { FaceUnit } from '@/body/sliders'
import { clamp, solveBoxed } from '@/core/linalg'
import type { MouthLook } from '@/photo/teeth'

/** The back of the upper lip in the middle: teeth stand behind it. */
const BACK = 554
/** Metres by which closed lips press on each other. */
const PRESSED = 0.00015
/** Metres by which the upper lip may hang in front of the lower one. */
const OVERHANG = 0.0025
/** Upper teeth end this far below the line between closed lips, and overlap the lower ones by as much. */
const SHOWN = 0.0028
/** Where nothing can be seen between parted lips, the teeth end this far below the upper one. */
const HIDDEN = 0.002
/** Teeth stand in the skull. They are at most this far from where the nose says. */
const LOOSE = 0.006
/** They stand this much closer to the lips than in the model. */
const FORWARD = 0.0012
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
  // Teeth stand a centimetre behind the lips, so a camera below the mouth sees more of the upper ones than their height
  // tells. What is compared with the photo is therefore how high things look, against the lower lip
  const tilt = look ? (input.tilt ?? 0) : 0
  const front = photo[columns[columns.length >> 1].lower[2] * 3 + 2]
  const lift = (z: number) => tilt * (z - front)
  const [upperLip, lowerLip] = middleOf(model, photo.map((p, i) => (i % 3 === 1 ? p + lift(photo[i + 1]) : p)))
  const gap = Math.max(0, upperLip - lowerLip)

  // --- teeth ---
  const size = toothSize(rest)
  const usual = teethAt(rest)
  const depth = residual[BACK * 3 + 2] + FORWARD
  const [upperLift, lowerLift] = [UPPER_ROW, LOWER_ROW].map(({ edge }) => lift(rest[edge * 3 + 2] + depth))
  const wanted = (look ? upperLip - (look.upper ? look.upper * gap : Math.min(HIDDEN, 0.25 * gap)) : (upperLip + lowerLip) / 2 - SHOWN * size) - upperLift
  const held = residual[nose * 3 + 1]
  const upperShift = clamp(wanted - usual.upper, held - LOOSE, held + LOOSE)
  const upperEdge = usual.upper + upperShift
  const closedLower = upperEdge + SHOWN * size
  const wide = model.express(rest.slice(), { jawOpen: 1 })
  /** How far an open jaw takes the lower teeth down, as it looks. */
  const drop = height(rest, LOWER_ROW.edge) - height(wide, LOWER_ROW.edge) + tilt * (rest[LOWER_ROW.edge * 3 + 2] - wide[LOWER_ROW.edge * 3 + 2])
  // lower teeth tell how far the jaw is open. Otherwise the lips do
  const jaw = look?.lower ? clamp((closedLower + lowerLift - (lowerLip + look.lower * gap)) / drop, 0, 1) : null

  // --- a face at rest with closed lips ---
  const amounts = Float64Array.from(UNITS, ([unit]) => expression[unit] ?? 0)
  const lower = Float64Array.from(amounts, () => 0)
  // lips that are closed in the photo are only pressed less at rest
  const upper = Float64Array.from(amounts, (v) => (look ? 1 : v))
  if (jaw !== null) amounts[0] = lower[0] = upper[0] = jaw
  const now = amounts.slice()
  const relaxed = (values: Float64Array) => {
    const p = photo.slice()
    const back: Expression = { ...expression }
    UNITS.forEach(([unit], k) => (back[unit] = values[k]))
    return model.express(p, back, -1)
  }
  const inner = columns.map((_, i) => i).slice(1, -1)
  for (let round = 0; round < 6; round++) {
    const at = lipGaps(model, relaxed(now), [0])
    const a = new Float64Array(inner.length * UNITS.length)
    const b = new Float64Array(inner.length)
    UNITS.forEach((_, k) => {
      const step = now[k] > 0.5 ? -0.08 : 0.08
      const moved = lipGaps(model, relaxed(now.map((v, i) => (i === k ? v + step : v))), [0])
      inner.forEach((c, r) => (a[r * UNITS.length + k] = (moved[c] - at[c]) / step / 0.0005))
    })
    inner.forEach((c, r) => {
      b[r] = -(at[c] + PRESSED) / 0.0005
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
  let lowerShift = closedLower - usual.lower
  if (look && !look.lower) {
    // they were not seen: the lower lip hides them, or the upper teeth
    const edge = closedLower + lowerLift - drop * (next.jawOpen ?? 0)
    const lip = lowerLip - 0.0005
    if (edge > lip && edge < upperEdge + upperLift) lowerShift += Math.max(-LOOSE, lip - edge)
  }
  const aside = residual[nose * 3]
  for (const [{ from, to }, shift] of [[TONGUE, Math.min(lowerShift, held)], [LOWER_ROW, lowerShift], [UPPER_ROW, upperShift]] as const) for (let v = from; v < to; v++) residual.set([aside, shift, residual[BACK * 3 + 2] + FORWARD], v * 3)
  return next
}
