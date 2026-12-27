/**
 * Clothes of the person in the photo as separate garments: a mesh that follows the body, and textures without
 * the light of the photo. The side that the photo does not show takes its picture and its folds from the
 * places the quilting points to.
 */
import type { ScanGarment } from '@/avatar/types'
import type { FoundGarment } from '@/fit/garments'
import { ARM_L, ARM_R, FOOT_L, FOOT_R, isLeg, LEG_L, LEG_R, SEAT, TRUNK, type Shell } from '@/fit/shell'
import type { Crop } from '@/photo/types'
import { backOf, bareArms, closeBoots, emptyBack, openArms, sheer, usualTones, withoutCuffs, withoutPeeps, type Back } from './back'
import { runBands } from './bands'
import { wearBelt } from './belt'
import { dropHem, levelHem, seamOf } from './borders'
import { foldBehind } from './foldBehind'
import { hangsOver, hemAtHip, layersOf, longLegs, plainLegs } from './cutOff'
import { borrow, cutsOf, seatOf } from './cuts'
import { hang, spanOf } from './hang'
import { calmHem, levelCuff } from './hem'
import { goesUnder, onlySleeve, openCoat } from './coat'
import { belowCollar, continuePrint, openFront } from './openShirt'
import type { Look } from './look'
import { evenCollar } from './neck'
import { compose, emptyFill, type Fill } from './quilt'
import { openBehind } from './opening'
import { crispPieces } from './pieces'
import { raiseStripes } from './rise'
import { sew } from './sew'
import { coveredBy, sheetOf } from './sheet'
import { shoesOn } from './last'
import { bakeShoes, type ShoesInput } from './shoe'
import { besideShoes, shaftsSeen } from './shoeShaft'
import { withoutLedges } from './ledge'
import { closed, slim } from './shape'
import { bareTwin, easeSleeves, lostSleeve, mirrorSleeve, offTheArms, offTheLegs, plainSleeves, shortSleeves, widenSleeve } from './sleeves'
import { pairShoes } from './shoes'
import type { Shot } from './shot'
import { strapEdges } from './strapEdge'
import { straps } from './straps'
import type { Roll, Unrolled } from './unroll'

export type { SuitLayout } from '@/fit/shell'

export interface ClothesBake {
  shell: Shell
  unrolled: Unrolled
  looks: Look[]
  shot: Shot
  garments: FoundGarment[]
  /** The view in which the garments were found. */
  crop: Crop
  /** Base vertices at rest, with everything the controls cannot express. */
  rest: Float32Array
  /** The triangles of the skin. */
  skin: Uint32Array
  /** One point per point of the shell at rest: the smooth body, and the cloth around it. */
  body: Float32Array
  outer: Float32Array
  /** Where the feet stand in the photo, null when they are bare or not in it. Without it shoes are only a layer over the foot. */
  shoes?: ShoesInput | null
  /** The photo's light without its exposure. */
  light?: Float32Array
  /** Garments that are made. Those left out are made elsewhere, as a coat is, but still hide what lies below them. */
  wanted?: (garment: number) => boolean
  /** For either arm whether another garment, made elsewhere, hides the sleeve of the top. */
  hidden?: boolean[]
  /** Brings points of the shell from rest into the pose and the place in front of the camera that they have in the photo. */
  pose?: (points: Float32Array) => Float32Array
}

export function bakeClothes(input: ClothesBake): ScanGarment[] {
  const { looks, garments, unrolled } = input
  const shoe = garments.findIndex((g) => g.slot === 'shoes')
  const tights = garments.findIndex((g) => g.slot === 'socks')
  offTheArms(looks, new Set(garments.flatMap(({ slot }, g) => (slot === 'bottom' || slot === 'socks' || slot === 'shoes' ? [g] : []))))
  sheer(looks[TRUNK])
  offTheLegs(looks, new Set(garments.flatMap(({ slot }, g) => (slot === 'top' || slot === 'outer' ? [g] : []))), usualTones(looks, garments.length))
  const usual = usualTones(looks, garments.length)
  const backs: Back[] = []
  const fills: Fill[] = []
  looks.forEach((look, part) => {
    if (part === FOOT_L || part === FOOT_R || part === SEAT) return
    backs[part] = look.known.length > 1 ? backOf(look, usual, part === TRUNK ? unrolled.skirt : null, part === TRUNK ? sleevesOf(looks) : -1) : emptyBack()
    if (part === TRUNK) {
      openBehind(look, backs[part], usual)
      crispPieces(look, backs[part], usual)
    }
    // boots have no gaps, and tights go on into the shoes
    if (isLeg(part)) for (const g of [tights, shoe]) if (g >= 0) closeBoots(look, backs[part], g)
  })
  const behind = [LEG_L, LEG_R].findIndex((part) => looks[part].behind)
  if (behind >= 0) mirrorSleeve(looks, backs, behind, new Set(garments.flatMap(({ slot }, g) => (slot === 'bottom' || slot === 'socks' ? [g] : []))), [LEG_L, LEG_R])
  if (!unrolled.skirt) {
    const [trunk, left, right] = [TRUNK, LEG_L, LEG_R].map((part) => ({ look: looks[part], back: backs[part] }))
    const seam = seamOf(input.shell, unrolled)
    const over = (a: number, b: number) => garments[a].layer > garments[b].layer
    const dropped = dropHem(trunk, [left, right], seam, over, usual)
    levelHem(trunk, [left, right], seam, over, dropped)
    calmHem(trunk.look, trunk.back, over)
  }
  const wanted = input.wanted ?? (() => true)
  const shirt = garments.findIndex((g) => g.slot === 'outer')
  const inShirt = garments.findIndex((g) => g.slot === 'top')
  if (shirt >= 0 && wanted(shirt) && inShirt >= 0) openFront(looks[TRUNK], backs[TRUNK], shirt, inShirt, usual[shirt])
  const tops = new Set(garments.flatMap((g, index) => (g.slot === 'top' || g.slot === 'dress' || g.slot === 'outer' ? [index] : [])))
  const rolled = (part: number) => ({ look: looks[part], back: backs[part] })
  const cutOff = hemAtHip(rolled(TRUNK), [LEG_L, LEG_R].map(rolled), new Set([...tops].filter((g) => garments[g].slot !== 'dress')))
  garments.forEach((g, index) => g.slot === 'bottom' && !unrolled.skirt && longLegs(rolled(TRUNK), [LEG_L, LEG_R].map(rolled), index, usual[index]))
  garments.forEach((g, index) => g.slot === 'bottom' && !unrolled.skirt && [LEG_L, LEG_R].forEach((part) => looks[part].known.length > 1 && levelCuff(looks[part], backs[part], index)))
  const sleeve = sleevesOf(looks)
  if (tops.has(sleeve)) for (const part of [ARM_L, ARM_R]) if (looks[part].known.length > 1) onlySleeve(looks[part], backs[part], sleeve, tops, usual[sleeve])
  const lost = lostSleeve(looks, backs, tops)
  if (lost >= 0) mirrorSleeve(looks, backs, lost, tops)
  const madeUp = lost < 0 && plainSleeves(looks, backs, tops, usual) >= 0
  if (input.hidden && inShirt >= 0) shortSleeves(looks, backs, inShirt, usual[inShirt], input.hidden)
  const bare = bareArms([backs[ARM_L], backs[ARM_R]], [ARM_L, ARM_R].map((part) => looks[part].roll.columns))
  const twin = bareTwin(looks, bare, tops)
  if (twin >= 0) bare[twin] = true
  bare.forEach((yes, n) => yes && withoutCuffs(looks[ARM_L + n], backs[ARM_L + n], tops))
  openArms(looks[TRUNK], backs[TRUNK], bare)
  if (!bare[0] && !bare[1]) evenCollar(looks[TRUNK], backs[TRUNK], tops)
  if (input.hidden && inShirt >= 0) belowCollar(looks[TRUNK], backs[TRUNK], inShirt)
  if (bare[0] || bare[1]) {
    const aside = placesOf(looks[TRUNK].roll, input, input.body, 0).map(Math.abs)
    straps(looks[TRUNK], backs[TRUNK], usual, aside, placesOf(looks[TRUNK].roll, input, input.body, 1), bare)
    strapEdges(looks[TRUNK], backs[TRUNK], aside, bare)
  }
  for (const pair of [[ARM_L, ARM_R], [LEG_L, LEG_R]]) garments.forEach((g, index) => g.slot !== 'shoes' && runBands(pair.map((p) => looks[p]), pair.map((p) => backs[p]), index))
  for (const g of tops) runBands([looks[TRUNK]], [backs[TRUNK]], g, true)
  foldBehind(looks[TRUNK], backs[TRUNK], tops)
  withoutPeeps(looks[TRUNK], backs[TRUNK], usual)
  const under = garments.findIndex((g) => g.slot === 'bottom')
  if (unrolled.skirt?.coat) openCoat(looks[TRUNK], backs[TRUNK], unrolled.skirt.garment, unrolled.skirt.row, under, usual[unrolled.skirt.garment], placesOf(looks[TRUNK].roll, input, input.outer, 0))
  else if (under >= 0) garments.forEach((g, index) => g.slot === 'top' && !wanted(index) && shirt < 0 && goesUnder(looks[TRUNK], backs[TRUNK], under, index, usual[under]))
  if (tights >= 0) for (const leg of [LEG_L, LEG_R]) if (looks[leg].known.length > 1) withoutPeeps(looks[leg], backs[leg], usual, true)
  const trousers = unrolled.skirt ? -1 : garments.findIndex((g) => g.slot === 'bottom')
  if (trousers >= 0) raiseStripes(rolled(TRUNK), [LEG_L, LEG_R].map(rolled), seamOf(input.shell, unrolled), trousers)
  backs.forEach((back, part) => {
    const look = looks[part]
    fills[part] = look.known.length > 1 ? compose(look, back) : emptyFill(1)
  })
  if (looks[TRUNK].belt) wearBelt(looks[TRUNK], backs[TRUNK], fills[TRUNK], looks[TRUNK].belt)
  const feet = [looks[FOOT_L], looks[FOOT_R]]
  pairShoes(
    feet,
    feet.map(({ roll }) => heightsOf(roll, input)),
    shoe,
  ).forEach(({ back, fill }, side) => {
    backs[FOOT_L + side] = back
    fills[FOOT_L + side] = fill
  })
  const seat = seatOf(looks[SEAT].roll, [LEG_L, LEG_R].map((part) => ({ part, roll: looks[part].roll, back: backs[part], fill: fills[part] })))
  backs[SEAT] = seat.back
  fills[SEAT] = seat.fill
  borrow(looks, backs, fills)
  const bottoms = (part: number, cell: number) => garments[backs[part].label[cell]]?.slot === 'bottom'
  const plain = plainLegs({ ...input, outer: slim(input, backs, tights, bare, trousers, tops) }, unrolled.skirt ? Infinity : input.shot.image.height - 3, bottoms)
  const slender = trousers >= 0 ? withoutLedges(input, plain, bottoms) : plain
  const folded = hang(input, closed({ ...input, outer: lost >= 0 ? widenSleeve(input, slender, lost) : madeUp ? easeSleeves(input, slender) : slender }, backs, fills), backs, fills, spanOf(garments, usual, looks[TRUNK], backs[TRUNK]))
  const points = shoe < 0 ? folded : shoesOn(input, folded)
  if (shirt >= 0 && wanted(shirt)) continuePrint(looks, backs, fills, garments[shirt], shirt, input.crop, input.shot, pixelsPerCell(looks))
  // polka dots and the like go on all around as well
  garments.forEach((g, index) => index !== shirt && wanted(index) && g.slot === 'top' && looks[TRUNK].dotted?.has(index) && continuePrint(looks, backs, fills, g, index, input.crop, input.shot, pixelsPerCell(looks), true))
  const sheets: Float32Array[] = []
  const cuts = garments.map((g, index) => !wanted(index) ? [] : cutsOf(index, g, garments, backs, fills, unrolled, looks, input.shell.crotch, (covers) => {
    const sheet = (sheets[index] = sheetOf(input.shell, input.body, points, coveredBy(input.shell, unrolled, looks, covers)))
    return (part) => ([0, 1, 2] as const).map((axis) => placesOf(looks[part].roll, input, sheet, axis))
  }))
  const { shoes, light } = input
  const made = shoe >= 0 && wanted(shoe) && shoes && light ? bakeShoes(garments[shoe], garments, shoes, { shot: input.shot, light, share: garments[shoe].share, crop: input.crop }) : null
  // shoes that nobody saw are not made up
  const unseen = shoes === null && shoe >= 0 && !shaftsSeen(looks, looks.map(({ roll }) => heightsOf(roll, input)), shoe)
  const heights = placesOf(looks[TRUNK].roll, input, input.body, 1)
  // jumpers and coats hang over any trousers that are worn with them, also over those that the photo does not show
  const hanging = [...tops].filter((g) => cutOff || unrolled.skirt?.garment === g || hangsOver({ roll: looks[TRUNK].roll, label: backs[TRUNK].label }, g, heights, input.shell.crotch))
  const layers = layersOf(garments, new Set(hanging))
  return garments.flatMap((g, index) => {
    if ((index === shoe && unseen) || !wanted(index)) return []
    if (index !== shoe || !made) {
      const sewn = sew(input, g, cuts[index], backs, sheets[index])
      return sewn ? [{ ...sewn, layer: layers[index] }] : []
    }
    if (made.socks) return tights >= 0 ? [made.shoes] : [made.socks, made.shoes]
    const rest = besideShoes(cuts[index], looks, looks.map(({ roll }) => heightsOf(roll, input)), made.collar, { body: input.body, outer: folded })
    const more = rest && !(rest.slot === 'socks' && tights >= 0) ? sew(input, g, rest.cuts, backs, rest.points) : null
    return more && rest ? [{ ...more, id: rest.id, slot: rest.slot, layer: rest.layer, label: rest.label }, made.shoes] : [made.shoes]
  })
}

/** The garment that covers both upper arms as far as the photo shows them, or -1. */
function sleevesOf(looks: Look[]): number {
  const worn = [ARM_L, ARM_R].map((part) => {
    const { label, known } = looks[part]
    const counts = new Map<number, number>()
    for (let i = 0; i < known.length * 0.45; i++) if (known[i]) counts.set(label[i], (counts.get(label[i]) ?? 0) + 1)
    const [g, n] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a), [-1, 0])
    return n > 100 ? g : -2
  })
  // one of them may be out of sight
  const [a, b] = worn
  return Math.max(-1, a === b || b === -2 ? a : a === -2 ? b : -1)
}

/** One coordinate of every cell at rest. */
function placesOf({ triangle, b1, b2 }: Roll, { shell }: ClothesBake, points: Float32Array, axis: 0 | 1 | 2): Float32Array {
  const at = (t: number, k: number) => points[shell.triangles[t * 3 + k] * 3 + axis]
  return Float32Array.from(triangle, (t, i) => (t < 0 ? 0 : (1 - b1[i] - b2[i]) * at(t, 0) + b1[i] * at(t, 1) + b2[i] * at(t, 2)))
}

const heightsOf = (roll: Roll, input: ClothesBake) => placesOf(roll, input, input.outer, 1)

/** Length of one cell in pixels of the photo, where it is seen best. */
function pixelsPerCell(looks: Look[]): number {
  const steps: number[] = []
  const { roll: { columns }, known, x, y } = looks[TRUNK]
  for (let i = columns; i < known.length; i += 7) if (known[i] && known[i - columns]) steps.push(Math.hypot(x[i] - x[i - columns], y[i] - y[i - columns]))
  return steps.sort((a, b) => a - b)[Math.floor(steps.length * 0.8)] ?? 1
}
