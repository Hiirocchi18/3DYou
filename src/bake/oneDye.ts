/**
 * Both legs of trousers are cut from one cloth. The wash may fade from the hip to the hem, but it does so on both legs
 * alike. What makes one of them darker or greyer than the other in the photo is therefore light, and goes there.
 */
import { linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { isArm, isLeg, TRUNK } from '@/fit/shell'
import type { Look } from './look'

/** Metres between two bands around a leg that are compared, and half the height of a band. */
const STEP = 0.02
const BAND = 0.045
/** Fewest cells that tell the colour of a band. */
const ENOUGH = 120
/** Two legs that differ in hue this clearly (Lab), or in lightness, are sewn from two cloths on purpose. */
const HUES = 0.2
const COLOURED = 16
const LIGHTER = 52
const FLOOR = 0.003

type Part = Pick<Look, 'roll' | 'known' | 'label' | 'hint' | 'own' | 'lit' | 'lab'>
type Colour = [number, number, number]

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]
const heightOf = ({ roll: { high, low, rows } }: Part, row: number) => high - ((row + 0.5) / rows) * (high - low)

/** Middle colour (as logarithms) of the cloth within heights, or null where too little of it is seen. */
function bandOf(look: Part, garment: number, from: number, to: number): Colour | null {
  const { roll: { columns: W, rows: H, high, low }, known, label, own } = look
  const row = (h: number) => Math.min(H, Math.max(0, Math.round(((high - h) / (high - low)) * H)))
  const mine: number[] = []
  for (let i = row(to) * W; i < row(from) * W; i += 2) if (known[i] && label[i] === garment) mine.push(i)
  return mine.length * 2 < ENOUGH ? null : ([0, 1, 2].map((k) => median(mine.map((i) => Math.log(own[i * 3 + k] + FLOOR)))) as Colour)
}

/** Whether two legs are meant to differ. */
export function twoCloths(a: Colour, b: Colour): boolean {
  const [p, q] = [a, b].map((c) => linearToLab(Math.exp(c[0]), Math.exp(c[1]), Math.exp(c[2])))
  const [s, t] = [p, q].map((c) => Math.hypot(c[1], c[2]))
  const cosine = (p[1] * q[1] + p[2] * q[2]) / Math.max(1e-6, s * t)
  return Math.abs(p[0] - q[0]) > LIGHTER || (Math.min(s, t) > COLOURED && cosine < HUES)
}

/** Whether these are the colours of blue denim, whose indigo wears off. */
function fades(colours: Colour[]): boolean {
  const [, a, b] = linearToLab(...([0, 1, 2].map((k) => Math.exp(median(colours.map((c) => c[k])))) as Colour))
  return b < -8 && b < 1.3 * a
}

/** Moves what tells the legs of a garment apart from its own colour into the light. Changes `own`, `lit` and `lab`. */
export function oneDye(looks: Part[], garment: number): void {
  const legs = looks.filter(({ roll, known, label }) => isLeg(roll.part) && known.some((k, i) => k && label[i] === garment))
  if (legs.length !== 2) return
  const high = Math.min(...legs.map(({ roll }) => roll.high))
  const low = Math.max(...legs.map(({ roll }) => roll.low))
  const heights: number[] = []
  for (let h = high; h > low; h -= STEP) heights.push(h)
  const bands = legs.map((look) => heights.map((h) => bandOf(look, garment, h - BAND, h + BAND)))
  const off = heights.map((_, n): Colour | null => {
    const [a, b] = [bands[0][n], bands[1][n]]
    return a && b ? (a.map((v, k) => b[k] - v) as Colour) : null
  })
  const both = off.flatMap((d, n) => (d ? [n] : []))
  if (both.length < 3) return
  if (both.filter((n) => twoCloths(bands[0][n]!, bands[1][n]!)).length > both.length / 2) return
  const usual = [0, 1, 2].map((k) => median(both.map((n) => off[n]![k])))
  // denim is worn pale in other places on each leg, so only what holds for the whole leg is light
  const denim = fades(legs.flatMap((_, side) => both.map((n) => bands[side][n]!)))
  // tears and shoes make single bands differ
  const even = heights.map((_, n) => denim ? usual : [0, 1, 2].map((k) => {
    let [sum, weight] = [usual[k] * 0.15, 0.15]
    for (const m of both) {
      const w = Math.exp(-(((m - n) * STEP) ** 2) / (2 * 0.05 ** 2))
      sum += w * off[m]![k]
      weight += w
    }
    return sum / weight
  }))
  // the leg in the light tells more about the dye than the one in the shade
  const light = [0, 1].map((side) => Math.exp(median(both.map((n) => (bands[side][n]![0] + bands[side][n]![1] + bands[side][n]![2]) / 3))))
  const goes = [light[1] / (light[0] + light[1]), -light[0] / (light[0] + light[1])]
  legs.forEach((look, side) => move(look, garment, (row) => {
    const place = Math.min(heights.length - 1.001, Math.max(0, (high - heightOf(look, row)) / STEP))
    const n = Math.floor(place)
    return [0, 1, 2].map((k) => goes[side] * (even[n][k] + (even[Math.min(heights.length - 1, n + 1)][k] - even[n][k]) * (place - n)))
  }, denim))
  // the seat goes on where the legs begin
  const trunk = looks.find(({ roll }) => roll.part === TRUNK)
  const seat = trunk && trunk.known.length > 1 ? bandOf(trunk, garment, trunk.roll.low, trunk.roll.low + 0.12) : null
  const thighs = legs.flatMap((look) => bandOf(look, garment, look.roll.high - 0.14, look.roll.high) ?? [])
  if (!trunk || !seat || thighs.length < 3) return
  const thigh = [0, 1, 2].map((k) => (thighs.length > 3 ? (thighs[k] + thighs[k + 3]) / 2 : thighs[k])) as Colour
  if (!twoCloths(seat, thigh)) move(trunk, garment, () => thigh.map((v, k) => v - seat[k]))
}

/** Differences of hue (Lab) between a sleeve and the trunk that are light: less is nothing, more is another cloth. The same for lightness. */
const TINGE = [2, 11]
const DIMMER = 14
/** Cloth whose own hue varies more than this has a pattern. */
const PLAIN = 5

/** Sleeves are of one cloth with the trunk: the blue shade on one of them, or the sun on the other, is no dye. */
export function oneDyeSleeves(looks: Part[], garment: number): void {
  const trunk = looks.find(({ roll }) => roll.part === TRUNK)
  const plain = (look: Part): Colour | null => {
    const mine: number[] = []
    for (let i = 0; i < look.known.length; i += 3) if (look.known[i] && look.label[i] === garment) mine.push(i)
    if (mine.length * 3 < ENOUGH * 4) return null
    const lab = [0, 1, 2].map((k) => median(mine.map((i) => look.lab[i * 3 + k]))) as Colour
    return median(mine.map((i) => Math.hypot(look.lab[i * 3 + 1] - lab[1], look.lab[i * 3 + 2] - lab[2]))) > PLAIN ? null : lab
  }
  const usual = trunk && trunk.known.length > 1 ? plain(trunk) : null
  if (!trunk || !usual) return
  for (const arm of looks) {
    if (!isArm(arm.roll.part) || arm.known.length < 2) continue
    const own = plain(arm)
    if (!own || Math.abs(own[0] - usual[0]) > DIMMER) continue
    const off = Math.hypot(own[1] - usual[1], own[2] - usual[2])
    if (off < TINGE[0] || off > TINGE[1]) continue
    const [from, to] = [arm, trunk].map((look) => bandOf(look, garment, look.roll.low, look.roll.high))
    if (from && to) move(arm, garment, () => to.map((v, k) => v - from[k]))
  }
}

/** Colour (Lab) from which on cloth counts as fully dyed. */
const DYED = 22
/** Lightness of threads that lost their dye. */
const PALE = 58

/**
 * Changes the own colour of a garment by factors (as logarithms) per row and keeps what the photo shows. Where the dye has
 * worn off (`worn`) the threads are white: they get brighter or darker with the rest, but no other hue.
 */
function move({ roll: { columns: W, rows: H }, known, label, hint, own, lit, lab }: Part, garment: number, change: (row: number) => number[], worn = false): void {
  for (let r = 0; r < H; r++) {
    const whole = change(r)
    const grey = (whole[0] + whole[1] + whole[2]) / 3
    let factor = whole.map(Math.exp)
    for (let i = r * W; i < (r + 1) * W; i++) {
      if (label[i] !== garment && (known[i] || hint?.[i] !== garment + 1)) continue
      if (worn) {
        // dark grey is indigo in the shade, pale grey has none left
        const dyed = Math.max(1 - smoothstep(PALE - 25, PALE, lab[i * 3]), Math.min(1, Math.hypot(lab[i * 3 + 1], lab[i * 3 + 2]) / DYED))
        factor = whole.map((v) => Math.exp(grey + (v - grey) * dyed))
      }
      for (let k = 0; k < 3; k++) {
        const o = i * 3 + k
        const photo = own[o] * lit[o]
        own[o] = Math.min(0.95, Math.max(0.0015, own[o] * factor[k]))
        lit[o] = photo / own[o]
      }
      lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
    }
  }
}
