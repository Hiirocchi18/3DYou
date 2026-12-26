/**
 * Coats have two sleeves. When one arm lies outside the photo or behind the person, nothing tells that it is dressed, and it
 * would stay bare. It gets the sleeve of the other arm, mirrored.
 */
import { ARM_L, ARM_R, isArm, isLeg, normalsOf, TRUNK } from '@/fit/shell'
import { apart, type Back } from './back'
import type { ClothesBake } from './clothes'
import type { Look } from './look'
import { CELL } from './unroll'

/** Share of the arm from the shoulder on that tells whether it is bare, and what share of it the photo has to show as skin for that. */
const UPPER = 0.45
const SKIN = 0.04
/** Share of the upper arm below which what the photo shows of its sleeve is only a glimpse, often of something else. */
const GLIMPSE = 0.05
/** What it has to show of the sleeve below that instead, as a share of the same area. */
const HALF = 0.12
/** The same where that shows quite another colour than the other sleeve: a scarf or a wall and no sleeve. */
const STRANGE = 0.3
const OTHER = 17
/** How much more of the other sleeve the photo has to show where one shows no more than folds. */
const MORE = 2
/** Share of the upper arm that a garment has to cover on the other side. */
const DRESSED = 0.7
const FEW = 500
/** Rows of a sleeve that are looked at together, and those over which its width begins at the shoulder. */
const RING = 10
const BEGIN = 14
/** Share of an arm that cloth of the trunk beside it can cover by mistake. */
const TRACE = 0.02
/** How far a sleeve stands off at the hand and at most, in metres. */
const CUFF = 0.012
const SLEEVE = 0.045

/** Metres that the sleeve of a T-shirt reaches down the arm. */
const SHORT = 0.17

type Seen = Pick<Look, 'roll' | 'known' | 'firm' | 'label'>
type Dressed = Pick<Back, 'label' | 'tone'>

/** For either arm whether a shirt or jacket hides on it what the top below has for a sleeve. */
export function hiddenSleeves(looks: Pick<Look, 'roll' | 'known' | 'label'>[], outer: number): boolean[] {
  return [ARM_L, ARM_R].map((part) => {
    const { roll: { columns: W }, known, label } = looks[part]
    let [over, other] = [0, 0]
    for (let i = 0; i < Math.min(known.length, W * Math.round(SHORT / CELL)); i++) if (known[i]) {
      if (label[i] === outer) over++
      else other++
    }
    return over >= other
  })
}

/**
 * Gives a top the sleeves of a T-shirt on the arms where another garment hides its own. Without them it would count as sleeveless,
 * and its wide armholes would show bare shoulders beside an open shirt.
 */
export function shortSleeves(looks: Pick<Look, 'roll' | 'known'>[], backs: Dressed[], top: number, usual: number[], hidden: boolean[]): void {
  ;[ARM_L, ARM_R].forEach((part, n) => {
    const { roll: { columns: W, triangle }, known } = looks[part]
    if (!hidden[n] || known.length <= 1) return
    const { label, tone } = backs[part]
    for (let i = 0; i < Math.min(known.length, W * Math.round(SHORT / CELL)); i++) {
      if (triangle[i] < 0 || label[i] >= 0) continue
      label[i] = top
      known[i] = 0
      tone.set(usual, i * 3)
    }
  })
}

/** The arm (0 left, 1 right) that has to be dressed like the other one, or -1. `tops` are the garments that have sleeves. */
export function lostSleeve(looks: (Pick<Seen, 'roll' | 'known' | 'label'> & { own?: Float32Array })[], backs: Pick<Back, 'label'>[], tops: ReadonlySet<number>): number {
  const arms = [ARM_L, ARM_R].map((part) => {
    const { roll: { triangle, columns, rows }, known, label, own } = looks[part]
    let [all, skin, cloth, dressed] = [0, 0, 0, 0]
    // of a bent arm the photo may show no more than the lower half of the sleeve
    const below = [...known.keys()].filter((i) => known[i] && i >= columns * Math.floor(rows * UPPER) && tops.has(label[i]))
    const lower = below.length
    const colours: number[][] = [[], [], []]
    for (let i = 0; i < columns * Math.floor(rows * UPPER); i++) {
      if (triangle[i] < 0) continue
      all++
      if (tops.has(backs[part].label[i])) dressed++
      if (!known[i]) continue
      if (label[i] < 0) skin++
      else {
        cloth++
        if (own) colours.forEach((list, k) => list.push(own[i * 3 + k]))
      }
    }
    const usual = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]
    const [colour, sleeve] = own ? [cloth ? colours.map(usual) : null, lower ? [0, 1, 2].map((k) => usual(below.map((i) => own[i * 3 + k]))) : null] : [null, null]
    // a sleeve that has one colour down to the hand is there, only in other light than its twin
    const whole = lower > HALF * all && !!colour && !!sleeve && apart(colour, sleeve) < OTHER
    return { all, skin, cloth, dressed, lower, colour, whole }
  })
  return arms.findIndex((own, n) => {
    const other = arms[1 - n]
    const strange = !own.whole && !!own.colour && !!other.colour && own.cloth < STRANGE * own.all && own.cloth < 0.7 * other.cloth && apart(own.colour, other.colour) > OTHER
    // an upper arm that points at the camera shows a few folds on top of each other, like the print of a hand on a plain sleeve
    const folds = own.cloth < STRANGE * own.all && own.lower < TRACE * own.all && other.cloth > MORE * own.cloth && other.lower > HALF * other.all
    return own.all > 0 && (folds || own.dressed < 0.3 * own.all || (own.cloth < GLIMPSE * own.all && own.lower < HALF * own.all) || strange) && own.skin < SKIN * own.all && other.cloth > FEW && other.dressed > DRESSED * other.all
  })
}

/**
 * The arm (0 left, 1 right) that goes bare like the other one, or -1: the photo shows no cloth of `tops` on it at all, because it is out
 * of sight or in the sleeve of an open shirt. Without this it would be dressed from the trunk down to the hand.
 */
export function bareTwin(looks: Pick<Seen, 'roll' | 'known' | 'label'>[], bare: boolean[], tops: ReadonlySet<number>): number {
  return bare.findIndex((yes, n) => {
    if (yes || !bare[1 - n]) return false
    const { roll: { triangle }, known, label } = looks[[ARM_L, ARM_R][n]]
    let [all, cloth] = [0, 0]
    for (let i = 0; i < known.length; i++) {
      if (triangle[i] >= 0) all++
      if (known[i] && tops.has(label[i])) cloth++
    }
    return cloth < TRACE * all
  })
}

/** Nobody wears trousers or shoes on an arm: what looks like that there lies beside or behind it. `lower` are those garments. Changes `looks`. */
export function offTheArms(looks: (Pick<Look, 'roll' | 'known' | 'firm' | 'label'> & Partial<Pick<Look, 'mixed' | 'hint' | 'torn'>>)[], lower: ReadonlySet<number>): void {
  for (const { roll, known, firm, label, mixed, hint, torn } of looks) {
    if (!isArm(roll.part)) continue
    for (let i = 0; i < known.length; i++) {
      for (const marks of [hint, torn]) if (marks?.[i] && lower.has(marks[i] - 1)) marks[i] = 0
      if (!lower.has(label[i])) continue
      label[i] = -1
      known[i] = firm[i] = 0
      if (mixed) mixed[i] = 0
    }
  }
}

/** Rows at the end of the trunk that tell whether a top reaches down to the legs, the fewest cells they have to show for that, and the share of them that a glimpse of it takes. */
const LAST = 30
const TELLS = 200
const TOUCHES = 0.02

/**
 * A top that ends at the waist has nothing on the legs: what looks like it there is a pale spot of the trousers, and stays one
 * if its colour is about theirs. `usual` are the colours of all garments. Changes `looks`.
 */
export function offTheLegs(looks: (Pick<Look, 'roll' | 'known' | 'firm' | 'label' | 'own'> & Partial<Pick<Look, 'mixed' | 'hint' | 'torn'>>)[], tops: ReadonlySet<number>, usual: number[][]): void {
  const { roll: { columns, rows }, known: seen, label: worn } = looks[TRUNK]
  const cells = new Map<number, number>()
  let all = 0
  for (let i = Math.max(0, rows - LAST) * columns; i < worn.length; i++) {
    if (!seen[i] || worn[i] < 0) continue
    cells.set(worn[i], (cells.get(worn[i]) ?? 0) + 1)
    all++
  }
  if (all < TELLS) return
  const [main] = [...cells].reduce((a, b) => (b[1] > a[1] ? b : a))
  for (const g of tops) {
    if (g === main || (cells.get(g) ?? 0) > TOUCHES * all) continue
    for (const { roll, known, firm, label, mixed, hint, torn, own } of looks) {
      if (!isLeg(roll.part)) continue
      for (let i = 0; i < known.length; i++) {
        for (const marks of [hint, torn]) if (marks?.[i] === g + 1) marks[i] = 0
        if (label[i] !== g) continue
        const same = known[i] && usual[main] && apart(own.subarray(i * 3, i * 3 + 3), usual[main]) < OTHER
        label[i] = same ? main : -1
        if (same) continue
        known[i] = firm[i] = 0
        if (mixed) mixed[i] = 0
      }
    }
  }
}

/** The cell of the other arm that lies opposite to a cell. */
const opposite = (from: Look['roll'], to: Look['roll'], i: number) => {
  const [r, c] = [Math.floor(i / from.columns), i % from.columns]
  return Math.min(to.rows - 1, Math.floor(((r + 0.5) / from.rows) * to.rows)) * to.columns + Math.min(to.columns - 1, Math.floor((1 - (c + 0.5) / from.columns) * to.columns))
}

/** Dresses one arm like the other, or one leg of `pair`. Changes its look and its back. */
export function mirrorSleeve(looks: Seen[], backs: Dressed[], lost: number, tops: ReadonlySet<number>, pair = [ARM_L, ARM_R]): void {
  const [part, twin] = lost ? [pair[1], pair[0]] : pair
  const { roll, known, firm, label: seen } = looks[part]
  const { label, tone } = backs[part]
  for (let i = 0; i < label.length; i++) {
    if (roll.triangle[i] < 0) continue
    const j = opposite(roll, looks[twin].roll, i)
    const garment = backs[twin].label[j]
    // a hand that the photo shows stays as it is, but no leg is half bare
    if (!tops.has(garment) || (label[i] >= 0 && !tops.has(label[i])) || (isArm(part) && known[i] && seen[i] < 0 && i > label.length * UPPER)) continue
    label[i] = garment
    tone.set(backs[twin].tone.subarray(j * 3, j * 3 + 3), i * 3)
    known[i] = firm[i] = 0
  }
}

/** Lets the mirrored sleeve stand off as far as the one in the photo. Returns new points. */
export function widenSleeve({ shell, unrolled, looks, body }: Pick<ClothesBake, 'shell' | 'unrolled' | 'looks' | 'body'>, outer: Float32Array, lost: number): Float32Array {
  const [part, twin] = lost ? [ARM_R, ARM_L] : [ARM_L, ARM_R]
  const { rows } = looks[part].roll
  const rings: number[][] = Array.from({ length: Math.ceil(looks[twin].roll.rows / RING) }, () => [])
  const each = (of: number, visit: (v: number, r: number) => void) => shell.partOf.forEach((p, t) => {
    if (p === of) for (let k = 0; k < 3; k++) visit(shell.triangles[t * 3 + k], unrolled.corners[(t * 3 + k) * 2 + 1])
  })
  each(twin, (v, r) => rings[Math.min(rings.length - 1, Math.max(0, Math.floor(r / RING)))].push(Math.hypot(...[0, 1, 2].map((k) => outer[v * 3 + k] - body[v * 3 + k]))))
  const wide = rings.map((list) => (list.length ? list.sort((a, b) => a - b)[list.length >> 1] : 0))
  // a cuff lies closer than the sleeve above it: beside a bag or a book the photo makes a funnel of it
  for (let n = 1; n < wide.length; n++) if (n > wide.length * 0.4) wide[n] = Math.min(wide[n], wide[n - 1], CUFF + (SLEEVE - CUFF) * (1 - n / (wide.length - 1)))
  const normals = normalsOf(shell, body)
  const out = outer.slice()
  each(part, (v, r) => {
    const at = Math.min(wide.length - 1, Math.max(0, (r / rows) * wide.length - 0.5))
    const n = Math.floor(at)
    const off = wide[n] + (wide[Math.min(wide.length - 1, n + 1)] - wide[n]) * (at - n)
    const s = Math.min(1, Math.max(0, r / BEGIN))
    for (let k = 0; k < 3; k++) out[v * 3 + k] = outer[v * 3 + k] * (1 - s) + (body[v * 3 + k] + normals[v * 3 + k] * off) * s
  })
  return out
}
