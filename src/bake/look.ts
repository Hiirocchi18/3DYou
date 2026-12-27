/**
 * Reads the photo into the unrolled limbs: which cells it shows, in which colour, with which folds, as part of
 * which garment, and what sits there only once (a zip, a logo, an open collar) and must not be repeated.
 */
import { distanceTo, linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { FoundGarment } from '@/fit/garments'
import { ARM_L as LEFT, ARM_R as RIGHT, isArm, isLeg, TRUNK, type Shell } from '@/fit/shell'
import { ARM_L, ARM_R } from '@/fit/worn'
import type { Crop } from '@/photo/types'
import { hideBelt, readBelt, type Belt } from './belt'
import { cornersBack } from './beside'
import { rename, renameLegs, sortBorder, withoutIslands, withoutThings, withoutWatches } from './borders'
import { withoutSleeves } from './crossed'
import { soberDark, tintOf } from './dark'
import { settleCloth } from './dye'
import { shade } from './light'
import { keepMarks } from './marks'
import { oneDye, oneDyeSleeves } from './oneDye'
import { evenRim } from './rim'
import { hiddenLeg, onBothLegs, withoutGround } from './ground'
import { openHoles } from './ripped'
import { shoulderOf } from './shoulder'
import { drawStripes } from './stripe'
import { CLOTH, HAIR, OTHER, SKIN, type Shot } from './shot'
import { dotsOf, withoutStrap } from './dots'
import { wholeTights, withoutHem } from './tights'
import { oneCoat } from './twoLights'
import type { Roll, Unrolled } from './unroll'
import { withoutSleeveStains } from './underSleeve'
import { paleDye, plainWhite } from './whites'

/** What the photo shows on one roll. */
export interface Look {
  roll: Roll
  /** 1 where the photo shows this place well. */
  known: Uint8Array
  /** The picture is a mixture here: cloth with skin, background or another garment. */
  mixed: Uint8Array
  /** 1 where it is shown so directly that nothing else may cover it. */
  firm: Uint8Array
  /** Place in the detail image. */
  x: Float32Array
  y: Float32Array
  /** Slopes of the seen surface against the mesh, around and along the limb. */
  around: Float32Array
  along: Float32Array
  /** Number of the garment, -1 for skin. */
  label: Int8Array
  /** Number of the garment plus one where the photo shows it at a grazing angle: enough for its colour, not for a picture. */
  hint?: Uint8Array
  /** Colour (linear) that the cloth has here whatever the cells around say, and how much of it: stripes. And the garment they belong to. */
  paint?: Float32Array
  painted?: number
  /** Number of the garment plus one at the frayed rims and in the holes of torn cloth. */
  torn?: Uint8Array
  /** The trunk as the camera sees it, whatever the networks take it for, and the belt that was found there. */
  glimpse?: Glimpse
  belt?: Belt
  /** 1 on the legs where the photo shows something for which the networks have no name. */
  dim?: Uint8Array
  /** 1 on a tube where the photo shows something else than its garment: the opening of a coat. */
  open?: Uint8Array
  /** A leg behind the other one, of which only scraps are seen: it is dressed like the other one. */
  behind?: boolean
  /** 1 on the trunk where a sleeve is close in the photo, which may hang in front of it. */
  aside?: Uint8Array
  /** 1 where a badge or a print is that says nothing about the cloth around it. */
  marks?: Uint8Array
  /** Garments with polka dots or other small repeated spots. */
  dotted?: Set<number>
  /** Light that falls on the place in the photo. */
  lit: Float32Array
  /** The light in which the avatar is drawn there: what the photo's light gives a surface that faces the same way. */
  drawn?: Float32Array
  /** Own colour without that light, linear and as Lab. */
  own: Float32Array
  lab: Float32Array
  /** Own colour, averaged over a centimetre of the same garment. */
  soft: Float32Array
}

/** Every cell that nothing covers: 1 for cloth and things, 2 for what looks like skin, with own colour and light. */
export interface Glimpse {
  open: Uint8Array
  own: Float32Array
  lit: Float32Array
}

/** Weakest light that is taken away. Below it the measurement says more about shadows than about the cloth. */
const DARKEST = 0.4
/** Cloth that turns further away from the camera than this (cosine) is only a smear, and beyond the second it may be replaced. */
const SEEN = 0.5
const FIRM = 0.5
/** Down to this one its colour still tells something. */
const HINT = 0.16
/** Belts are told from what is seen at least this directly. */
const GLIMPSE = 0.3
const NAMED = 0.12

export interface LookInput {
  shell: Shell
  unrolled: Unrolled
  /** Camera-space points and normals of the clothes layer. */
  points: Float32Array
  normals: Float32Array
  shot: Shot
  light: Float32Array
  garments: FoundGarment[]
  crop: Crop
  /** Pixels of the detail image near a visible hand, where skin says nothing about openings in the cloth. */
  hands: Uint8Array
  /** Limb per pixel of the view in which the garments were found. */
  limbs: Uint8Array
}

/** Reads the photo into the rolls. */
export function readLook(input: LookInput): Look[] {
  // the arms first: only a sleeve can lie in front of the trunk, not the skin of a bare arm
  const { rolls } = input.unrolled
  const sleeved = [ARM_L, ARM_R].map((limb) => ({ limb, look: lookOf(rolls[limb === ARM_L ? LEFT : RIGHT], input, new Uint8Array(0)) }))
  const arms = aroundArms(input, sleeved.filter(({ look }) => !bareSkin(look)).map(({ limb }) => limb))
  const looks = rolls.map((roll, part) => (part === LEFT || part === RIGHT ? sleeved[part - LEFT].look : lookOf(roll, input, arms)))
  const { aside } = looks[TRUNK]
  if (aside) withoutSleeveStains(looks[TRUNK], aside, new Set(input.garments.flatMap(({ slot }, g) => (slot === 'top' || slot === 'dress' || slot === 'outer' ? [g] : []))))
  looks.forEach(withoutWatches)
  sortBorder(looks, input.garments.length, input.garments.findIndex((g) => g.slot === 'shoes'))
  looks.forEach(rename)
  renameLegs(looks)
  const [top, bottom] = (['top', 'bottom'] as const).map((slot) => input.garments.findIndex((g) => g.slot === slot))
  if (top >= 0 && bottom >= 0 && !input.unrolled.skirt) cornersBack(looks, top, bottom)
  wholeTights(looks, input.garments.findIndex((g) => g.slot === 'socks'))
  openHoles(looks, input.unrolled.skirt ? -1 : input.garments.findIndex((g) => g.slot === 'bottom'))
  findBelt(looks, input)
  input.garments.forEach(({ slot }, g) => {
    const dots = slot === 'shoes' ? null : dotsOf(looks, g)
    if (dots)
      looks.forEach((look, part) => {
        ;(look.dotted ??= new Set()).add(g)
        const own = dots[part]
        if (own) withoutStrap(look, g, own)
      })
    const marks = slot === 'shoes' ? [] : looks.map((look, part) => keepMarks(look, g, dots?.[part]))
    brighten(looks, g)
    if (slot === 'shoes') return
    const kinds = settleCloth(looks, g)
    looks.forEach((look, part) => evenRim(look, g, kinds?.[part]))
    for (const restore of marks) restore()
  })
  const tints = input.garments.map((_, g) => tintOf(looks, g))
  input.garments.forEach(({ slot }, g) => {
    if (slot === 'shoes') return
    // the plainest of the other dark things tells what black looks like in this photo
    const black = tints.reduce((best, t, n) => (n !== g && t && (!best || Math.hypot(...t) < Math.hypot(...best)) ? t : best), null)
    looks.forEach((look) => soberDark(look, g, black))
    plainWhite(looks, g)
    paleDye(looks, g)
    // below a coat trousers can count as tights
    if (slot === 'socks') {
      withoutHem(looks, g, input.garments.flatMap(({ slot: other }, n) => (other === 'shoes' || n === g ? [] : [n])))
      hiddenLeg(looks, g)
    }
    if (!onBothLegs(slot, input.unrolled.skirt)) return
    if (input.unrolled.skirt) {
      hiddenLeg(looks, g)
      return
    }
    looks.forEach((look) => isLeg(look.roll.part) && withoutThings(look, g))
    withoutGround(looks, g)
    hiddenLeg(looks, g)
    oneDye(looks, g)
  })
  looks.forEach(withoutIslands)
  input.garments.forEach(({ slot }, g) => (slot === 'top' || slot === 'dress' || slot === 'outer') && oneCoat(looks, g))
  input.garments.forEach(({ slot }, g) => slot === 'top' && oneDyeSleeves(looks, g))
  input.garments.forEach(({ slot }, g) => slot === 'top' && withoutSleeves(looks[TRUNK], g))
  drawStripes(looks, input.garments.length, new Set(input.garments.flatMap(({ slot }, g) => (slot === 'top' || slot === 'outer' ? [g] : []))))
  looks.forEach(withoutScraps)
  looks.forEach(soften)
  return looks
}

/** Finds the belt and keeps it out of the way of what tells the dye of a cloth from its light. */
function findBelt(looks: Look[], { garments, unrolled }: LookInput): void {
  const trunk = looks[TRUNK]
  const { glimpse } = trunk
  if (!glimpse || unrolled.skirt) return
  const tops = garments.flatMap(({ slot }, g) => (slot === 'top' ? [g] : []))
  const belt = readBelt(trunk, looks.filter(({ roll }) => isLeg(roll.part)), glimpse, tops, garments.findIndex(({ slot }) => slot === 'bottom'))
  if (!belt) return
  trunk.belt = belt
  hideBelt(trunk, belt)
}

/** Fewest cells of an upper arm that tell whether it is bare, and the share of skin from which on it is. */
const UPPER = 100
const BARE = 0.75

/** Whether the photo shows the skin of an upper arm. The strap of a top reaches a little onto it. */
export function bareSkin({ known, label }: Pick<Look, 'known' | 'label'>): boolean {
  let [skin, all] = [0, 0]
  for (let i = 0; i < known.length * 0.4; i++) {
    if (!known[i]) continue
    all++
    if (label[i] < 0) skin++
  }
  return all > UPPER && skin > BARE * all
}

/** Metres from an arm within which its sleeve surely covers the trunk, and within which a wide one can. */
const SLEEVE = 0.018
const WIDE = 0.06

/** A sleeve is wider than the arm in it. This close to one (1), what lies in front of the trunk may be the sleeve, and a bit further (2) that of a wide one. */
function aroundArms({ limbs, garments, crop, shot, points }: LookInput, sleeved: number[]): Uint8Array {
  const size = garments[0]?.share.width ?? 1
  const arm = Float32Array.from(limbs, (l) => (sleeved.includes(l) ? 1 : 0))
  if (size * size !== arm.length) return new Uint8Array(size * size)
  const depth = points.reduce((sum, v, i) => (i % 3 === 2 ? sum - v : sum), 0) / (points.length / 3)
  const scale = shot.toPhoto(1, 0)[0] - shot.toPhoto(0, 0)[0]
  const reach = ((SLEEVE * shot.camera.focal * scale) / depth) * (size / (2 * crop.half))
  const far = distanceTo({ width: size, height: size, data: arm })
  return Uint8Array.from(far.data, (d) => (d < reach ? 1 : d < (reach * WIDE) / SLEEVE ? 2 : 0))
}

/** Largest share of a leg or sleeve that counts as a scrap. */
const SCRAP = 0.12

/**
 * Scraps of another colour at the edge of what is seen look like stains, so the plain cloth goes on instead. Stripes
 * that are drawn there already stay.
 */
function withoutScraps({ roll, known, firm, label, own, lab: fine, paint }: Look): void {
  const limb = isArm(roll.part) || isLeg(roll.part)
  if (!limb && roll.part !== TRUNK) return
  const { columns: W, rows: H } = roll
  for (const g of new Set(label)) {
    const mine: number[] = []
    for (let i = 0; i < known.length; i++) if (known[i] && label[i] === g) mine.push(i)
    if (g < 0 || mine.length < 500) continue
    // the threads of melange differ as much as a stain does, but not over half a centimetre
    const mask = Float32Array.from(known, (k, i) => (k && label[i] === g ? 1 : 0))
    const amount = blur(mask, W, H, 1)
    const calm = [0, 1, 2].map((k) => blur(mask.map((m, i) => m * own[i * 3 + k]), W, H, 1))
    const lab = fine.slice()
    for (const i of mine) lab.set(linearToLab(calm[0][i] / amount[i], calm[1][i] / amount[i], calm[2][i] / amount[i]), i * 3)
    const usual = [0, 1, 2].map((k) => mine.map((i) => lab[i * 3 + k]).sort((a, b) => a - b)[mine.length >> 1])
    // white cloth in the blue shade of hair or of a strap is still white
    if (usual[0] > 78 && Math.hypot(usual[1], usual[2]) < 14) {
      const blue = mine.filter((i) => lab[i * 3] < usual[0] - 14 && usual[2] - lab[i * 3 + 2] > 5)
      // and so is white cloth in the glow of an arm beside it
      for (const tinted of [blue.length < SCRAP * mine.length ? blue : [], glowing(mine, lab, usual, known, W)]) {
        const white = [0, 1, 2].map((k) => mine.map((i) => own[i * 3 + k]).sort((a, b) => a - b)[mine.length >> 1])
        for (const i of tinted) {
          for (let k = 0; k < 3; k++) own[i * 3 + k] = Math.min(WHITEST, own[i * 3 + k] * (white[k] / Math.max(0.02, calm[k][i] / amount[i])))
          const now = linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2])
          fine.set(now, i * 3)
          lab.set(now, i * 3)
        }
      }
    }
    const odd = new Uint8Array(known.length)
    // worn denim turns white, and that is no stain
    const denim = usual[2] < -8 && usual[2] < 1.3 * usual[1]
    // other light makes cloth brighter or darker, but hardly gives it another colour
    for (const i of mine) {
      const worn = denim ? Math.min(1, Math.max(0, (lab[i * 3 + 1] * usual[1] + lab[i * 3 + 2] * usual[2]) / (usual[1] ** 2 + usual[2] ** 2))) : 1
      const colour = Math.hypot(lab[i * 3 + 1] - worn * usual[1], lab[i * 3 + 2] - worn * usual[2])
      // dark cloth beside a bag: what lies in front of it is paler
      if (colour > 14 || (!denim && usual[0] < 40 && lab[i * 3] > usual[0] + 10 && colour > 4)) odd[i] = 1
    }
    const seen = new Uint8Array(known.length)
    const scraps: number[][] = []
    const second: number[][] = []
    for (const start of mine) {
      if (!odd[start] || seen[start]) continue
      const group = [start]
      seen[start] = 1
      let edge = false
      let drawn = false
      let open = 0
      let [top, end] = [H, 0]
      for (let q = 0; q < group.length; q++) {
        const c = group[q] % W
        const r = (group[q] / W) | 0
        top = Math.min(top, r)
        end = Math.max(end, r)
        if (!known[r * W + ((c + 4) % W)] || !known[r * W + ((c + W - 4) % W)]) open++
        for (let dr = -2; dr <= 2; dr++)
          for (let dc = -2; dc <= 2; dc++) {
            const j = Math.min(H - 1, Math.max(0, r + dr)) * W + ((c + dc + W) % W)
            if (paint?.[j * 4 + 3]) drawn = true
            if (!known[j]) edge = true
            else if (odd[j] && !seen[j] && label[j] === g) {
              seen[j] = 1
              group.push(j)
            }
          }
      }
      // on the trunk only a narrow strip along the outline cannot belong to the garment
      const strip = end - top > 30 && group.length < 14 * (end - top) && open > 0.35 * group.length
      if (limb && runsAcross(group, mine, W, top, end)) continue
      if (group.length > SCRAP * mine.length) second.push(group)
      else if (!drawn && edge && (limb || strip)) scraps.push(group)
    }
    // the shirt in an open jacket shows again in a narrow strip beside the hand that hides the rest of it
    const toneOf = (cells: number[]) => [0, 1, 2].map((k) => cells.map((i) => lab[i * 3 + k]).sort((a, b) => a - b)[cells.length >> 1])
    const shirts = limb ? [] : second.map(toneOf)
    for (const group of scraps) {
      if (shirts.length && isMore(toneOf(group), shirts, usual)) continue
      for (const i of group)
        for (let dr = -3; dr <= 3; dr++)
          for (let dc = -3; dc <= 3; dc++) {
            const j = Math.min(H - 1, Math.max(0, ((i / W) | 0) + dr)) * W + (((i % W) + dc + W) % W)
            if (label[j] === g) known[j] = firm[j] = 0
          }
    }
  }
}

/** How far (Lab, lightness x 0.6) a strip may be from the second cloth of a garment to be more of it, as a share of how far that is from the first. */
const MORE = 0.4

/** Whether a tone is that of another cloth which the garment shows elsewhere, and not of the garment itself or of anything else. */
const isMore = (tone: number[], others: number[][], usual: number[]): boolean => {
  const apart = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * 0.6, a[1] - b[1], a[2] - b[2])
  return others.some((other) => apart(tone, other) < MORE * apart(other, usual))
}

/** Smallest spot of glow in cells, and the largest share of the cloth. */
const GLOW = [120, 0.2]
const WHITEST = 0.95

/**
 * Skin close to white cloth lights it up in a warm tone. That spot is wide, ends slowly and reaches the outline or the arm,
 * which the pattern of a cloth hardly ever does all at once.
 */
export function glowing(mine: number[], lab: Float32Array, usual: number[], known: Uint8Array, W: number): number[] {
  const warm = new Uint8Array(known.length)
  for (const i of mine) {
    const [a, b] = [lab[i * 3 + 1] - usual[1], lab[i * 3 + 2] - usual[2]]
    if (a > 2.5 && a + b > 6 && b > -0.3 * a && Math.hypot(a, b) < 42 && lab[i * 3] > usual[0] - 40) warm[i] = 1
  }
  const out: number[] = []
  for (const start of mine) {
    if (warm[start] !== 1) continue
    const spot = [start]
    warm[start] = 2
    let open = 0
    for (let q = 0; q < spot.length; q++) {
      const c = spot[q] % W
      const row = spot[q] - c
      for (const j of [row + ((c + 1) % W), row + ((c + W - 1) % W), spot[q] - W, spot[q] + W]) {
        if (!known[j]) open++
        if (warm[j] !== 1) continue
        warm[j] = 2
        spot.push(j)
      }
    }
    if (spot.length > GLOW[0] && open > 0.6 * Math.sqrt(spot.length)) out.push(...spot)
  }
  return out.length < GLOW[1] * mine.length ? out : []
}

/** A cuff or a stripe crosses the visible part of a limb from side to side, which a stain does not. */
function runsAcross(group: number[], mine: number[], W: number, top: number, end: number): boolean {
  if (end - top > 40) return false
  const [some, all] = [new Set(group.map((i) => i % W)), new Set<number>()]
  for (const i of mine) if (i >= top * W && i < (end + 1) * W) all.add(i % W)
  return some.size > 0.7 * all.size && all.size > 12
}

function soften({ roll: { columns, rows }, known, label, own, soft }: Look): void {
  for (const g of new Set(label)) {
    const mask = Float32Array.from(label, (l, i) => (l === g && known[i] ? 1 : 0))
    const amount = blur(mask, columns, rows, 2)
    for (let k = 0; k < 3; k++) {
      const sum = blur(mask.map((m, i) => m * own[i * 3 + k]), columns, rows, 2)
      for (let i = 0; i < mask.length; i++) if (mask[i]) soft[i * 3 + k] = Math.max(1e-3, sum[i] / amount[i])
    }
  }
}

const luminance = (rgb: Float32Array, i: number) => 0.21 * rgb[i * 3] + 0.72 * rgb[i * 3 + 1] + 0.07 * rgb[i * 3 + 2]

/** What is brighter in the photo than its cloth usually is does not lie in the shade, whatever the measured light says. */
function brighten(looks: Look[], garment: number): void {
  const values: number[] = []
  for (const { known, label, own } of looks) for (let i = 0; i < known.length; i += 3) if (known[i] && label[i] === garment) values.push(luminance(own, i))
  if (!values.length) return
  const usual = values.sort((a, b) => a - b)[values.length >> 1]
  for (const { known, label, own, lit, lab } of looks)
    for (let i = 0; i < known.length; i++) {
      if (label[i] !== garment || !lit[i * 3]) continue
      const seen = [0, 1, 2].map((k) => own[i * 3 + k] * lit[i * 3 + k])
      const s = smoothstep(usual, 1.6 * usual, 0.21 * seen[0] + 0.72 * seen[1] + 0.07 * seen[2])
      if (s <= 0) continue
      for (let k = 0; k < 3; k++) {
        const o = i * 3 + k
        if (lit[o] < 1) lit[o] += (1 - lit[o]) * s
        own[o] = Math.min(1, seen[k] / lit[o])
      }
      lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
    }
}

/** What can be on the legs below a skirt or a dress. The corner of a coat that hangs lower lies in front of them. */
const below = (slot: FoundGarment['slot']) => slot === 'socks' || slot === 'shoes'
/** What nobody wears on the arms. */
const lower = (slot: FoundGarment['slot']) => slot === 'bottom' || below(slot)

function lookOf(roll: Roll, { shell, unrolled, points, normals, shot, light, garments, crop, hands }: LookInput, arms: Uint8Array): Look {
  const { columns, rows, triangle, b1, b2 } = roll
  const cells = columns * rows
  const out: Look = {
    roll,
    known: new Uint8Array(cells),
    mixed: new Uint8Array(cells),
    firm: new Uint8Array(cells),
    x: new Float32Array(cells),
    y: new Float32Array(cells),
    around: new Float32Array(cells),
    along: new Float32Array(cells),
    label: new Int8Array(cells).fill(-1),
    lit: new Float32Array(cells * 3).fill(1),
    hint: new Uint8Array(cells),
    drawn: new Float32Array(cells * 3).fill(1),
    own: new Float32Array(cells * 3),
    lab: new Float32Array(cells * 3),
    soft: new Float32Array(cells * 3),
  }
  const T = shell.triangles
  const { skirt } = unrolled
  const place = new Float32Array(cells * 3)
  const normal = new Float32Array(cells * 3)
  for (let i = 0; i < cells; i++) {
    const t = triangle[i]
    if (t < 0) continue
    const w = [1 - b1[i] - b2[i], b1[i], b2[i]]
    for (let k = 0; k < 3; k++) {
      const v = T[t * 3 + k] * 3
      for (let c = 0; c < 3; c++) {
        place[i * 3 + c] += w[k] * points[v + c]
        normal[i * 3 + c] += w[k] * normals[v + c]
      }
    }
    const l = Math.hypot(normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]) || 1
    for (let c = 0; c < 3; c++) normal[i * 3 + c] /= l
  }
  const at = new Float64Array(3)
  const m = new Float64Array(3)
  const share = new Float32Array(4)
  const rgb = [0, 0, 0]
  const lit = [0, 0, 0]
  const size = garments[0]?.share.width ?? 1
  const toView = (shot.image.width && size / (2 * crop.half)) || 1
  const first = new Uint8Array(cells)
  const orphan = new Uint8Array(cells)
  const glimpse = roll.part === TRUNK && !skirt ? { open: new Uint8Array(cells), own: new Float32Array(cells * 3), lit: new Float32Array(cells * 3).fill(1) } : undefined
  out.glimpse = glimpse
  const shoulder = roll.part === TRUNK ? shoulderOf(roll) : undefined
  const nameless = (j: number) => share[CLOTH] + share[OTHER] + share[SKIN] < 0.5 || (share[CLOTH] + share[OTHER] < 0.4 && share[SKIN] < 0.5 && garments.every((g) => g.share.data[j] < 0.5))
  const dim = isLeg(roll.part) && !skirt ? (out.dim = new Uint8Array(cells)) : undefined
  for (let i = 0; i < cells; i++) {
    if (triangle[i] < 0) continue
    const [px, py, pz] = [place[i * 3], place[i * 3 + 1], place[i * 3 + 2]]
    const [nx, ny, nz] = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]]
    shot.place(px, py, pz, at)
    out.x[i] = at[0]
    out.y[i] = at[1]
    const facing = -(nx * px + ny * py + nz * pz) / Math.hypot(px, py, pz)
    if (facing < HINT || shot.visible(at[0], at[1], at[2], 0.008) < 0.5) continue
    const safe = shot.material(at[0], at[1], share)
    // which garment
    const [u, v] = shot.toPhoto(at[0], at[1])
    const j = Math.min(size - 1, Math.max(0, Math.floor((v - crop.cy + crop.half) * toView))) * size + Math.min(size - 1, Math.max(0, Math.floor((u - crop.cx + crop.half) * toView)))
    // a bag in front of the waist has no name left at all
    if (glimpse && facing > GLIMPSE && share[CLOTH] + share[OTHER] + share[SKIN] > NAMED && arms[j] !== 1 && !hands[(at[1] | 0) * shot.image.width + (at[0] | 0)]) {
      shot.color(at[0], at[1], rgb)
      shade(light, nx, ny, nz, lit)
      glimpse.open[i] = share[SKIN] > 0.5 ? 2 : 1
      for (let k = 0; k < 3; k++) {
        glimpse.lit[i * 3 + k] = Math.max(DARKEST, lit[k])
        glimpse.own[i * 3 + k] = Math.min(1, Math.max(0.0015, rgb[k] / glimpse.lit[i * 3 + k]))
      }
    }
    if (safe < 0.6) continue
    if (dim && facing > SEEN && share[HAIR] < 0.25 && nameless(j) && !hands[(at[1] | 0) * shot.image.width + (at[0] | 0)]) {
      dim[i] = 1
      shot.color(at[0], at[1], rgb)
      shade(light, nx, ny, nz, lit)
      for (let k = 0; k < 3; k++) {
        out.drawn![i * 3 + k] = lit[k]
        out.lit[i * 3 + k] = Math.max(DARKEST, lit[k])
        out.own[i * 3 + k] = Math.min(1, Math.max(0.0015, rgb[k] / out.lit[i * 3 + k]))
      }
      out.lab.set(linearToLab(out.own[i * 3], out.own[i * 3 + 1], out.own[i * 3 + 2]), i * 3)
      continue
    }
    if (share[HAIR] > 0.25 || share[CLOTH] + share[OTHER] + share[SKIN] < 0.5) continue
    if (arms[j] && roll.part === TRUNK && !shoulder?.[i]) {
      if (arms[j] === 1) continue
      ;(out.aside ??= new Uint8Array(cells))[i] = 1
    }
    // what surely is cloth goes to the likeliest garment
    let best = share[CLOTH] > 0.85 ? 0.3 : 0.5
    let mine = -1
    garments.forEach((g, k) => {
      if (g.share.data[j] > best) [best, mine] = [g.share.data[j], k]
    })
    // trousers that show beside a wrist hang behind it
    if (isArm(roll.part) && mine >= 0 && lower(garments[mine].slot)) continue
    if (facing < SEEN) {
      if (mine < 0) continue
      shot.color(at[0], at[1], rgb)
      shade(light, nx, ny, nz, lit)
      out.hint![i] = mine + 1
      for (let k = 0; k < 3; k++) {
        out.drawn![i * 3 + k] = lit[k]
        out.lit[i * 3 + k] = Math.max(DARKEST, lit[k])
        out.own[i * 3 + k] = Math.min(1, Math.max(0.0015, rgb[k] / out.lit[i * 3 + k]))
      }
      out.lab.set(linearToLab(out.own[i * 3], out.own[i * 3 + 1], out.own[i * 3 + 2]), i * 3)
      continue
    }
    out.label[i] = mine
    if (out.label[i] < 0 && (hands[(at[1] | 0) * shot.image.width + (at[0] | 0)] || share[SKIN] < 0.5)) continue
    // a skirt is nothing but skirt: what else shows up there hangs in front of it, and none of it is on the legs
    if (skirt && (roll.part === TRUNK ? i >= skirt.row * columns && out.label[i] !== skirt.garment : isLeg(roll.part) && out.label[i] >= 0 && !below(garments[out.label[i]].slot))) {
      if (skirt.coat && roll.part === TRUNK && (out.label[i] >= 0 || !hands[(at[1] | 0) * shot.image.width + (at[0] | 0)])) (out.open ??= new Uint8Array(cells))[i] = 1
      out.label[i] = -1
      continue
    }
    first[i] = 1
    if (out.label[i] < 0 && share[CLOTH] > 0.8) orphan[i] = 1
    if (out.label[i] >= 0) {
      const { data } = garments[out.label[i]].share
      const here = Math.min(data[j], data[Math.max(0, j - 2)], data[Math.min(data.length - 1, j + 2)], data[Math.max(0, j - 2 * size)], data[Math.min(data.length - 1, j + 2 * size)])
      out.mixed[i] = here < 0.85 || share[CLOTH] + share[OTHER] < 0.85 ? 1 : 0
    }
    out.firm[i] = facing > FIRM ? 1 : 0
    // relief and own colour
    shot.normal(at[0], at[1], m)
    const r = (i / columns) | 0
    const c = i % columns
    const right = r * columns + ((c + 1) % columns)
    const left = r * columns + ((c + columns - 1) % columns)
    const a = direction(place, triangle, left, right, nx, ny, nz)
    const mn = Math.max(0.25, m[0] * nx + m[1] * ny + m[2] * nz)
    if (a) {
      // second direction: down the limb, at right angles to the first
      const b = [a[1] * nz - a[2] * ny, a[2] * nx - a[0] * nz, a[0] * ny - a[1] * nx]
      out.around[i] = clip((m[0] * a[0] + m[1] * a[1] + m[2] * a[2]) / mn)
      out.along[i] = clip((m[0] * b[0] + m[1] * b[1] + m[2] * b[2]) / mn)
    }
    shot.color(at[0], at[1], rgb)
    shade(light, m[0], m[1], m[2], lit)
    for (let k = 0; k < 3; k++) {
      out.drawn![i * 3 + k] = lit[k]
      out.lit[i * 3 + k] = Math.max(DARKEST, lit[k])
      out.own[i * 3 + k] = Math.min(1, Math.max(0.0015, rgb[k] / out.lit[i * 3 + k]))
    }
    out.lab.set(linearToLab(out.own[i * 3], out.own[i * 3 + 1], out.own[i * 3 + 2]), i * 3)
  }
  adopt(orphan, out.label, columns)
  // a calm edge: cells that stand alone or in thin strips are not worth copying
  const cover = Float32Array.from(triangle, (t) => (t >= 0 ? 1 : 0))
  const near = blur(Float32Array.from(first), columns, rows, 4)
  const all = blur(cover, columns, rows, 4)
  for (let i = 0; i < cells; i++) {
    out.known[i] = first[i] && near[i] > 0.6 * all[i] ? 1 : 0
    out.firm[i] &= out.known[i]
  }
  // far from every border an uncertain garment is a question of its name, not a mixture
  const border = Float32Array.from(first, (f, i) => (f && out.label[i] === out.label[i - (i % columns) + ((i + 1) % columns)] && (i < columns || out.label[i] === out.label[i - columns]) ? 0 : 1))
  const beside = blur(border, columns, rows, 3)
  for (let i = 0; i < cells; i++) if (beside[i] < 1e-4) out.mixed[i] = 0
  return out
}

/** Cells below this number are noise at a border, not a piece of cloth. */
const PIECE = 40

/**
 * Nothing that the photo shows as cloth may be missing: pieces that belong to no garment go to the one beside them with
 * the longest common border. Changes `label`.
 */
export function adopt(orphan: Uint8Array, label: Int8Array, W: number): void {
  const seen = new Uint8Array(orphan.length)
  for (let start = 0; start < orphan.length; start++) {
    if (!orphan[start] || seen[start]) continue
    const piece = [start]
    seen[start] = 1
    const beside = new Map<number, number>()
    for (let q = 0; q < piece.length; q++) {
      const c = piece[q] % W
      const row = piece[q] - c
      for (const j of [row + ((c + 1) % W), row + ((c + W - 1) % W), piece[q] - W, piece[q] + W]) {
        if (j < 0 || j >= orphan.length) continue
        if (orphan[j] && !seen[j]) {
          seen[j] = 1
          piece.push(j)
        } else if (label[j] >= 0) beside.set(label[j], (beside.get(label[j]) ?? 0) + 1)
      }
    }
    if (piece.length < PIECE || !beside.size) continue
    const [garment] = [...beside].reduce((a, b) => (b[1] > a[1] ? b : a))
    for (const i of piece) label[i] = garment
  }
}

const clip = (v: number) => Math.min(1.2, Math.max(-1.2, v))

/** Unit direction from one cell to another, within the surface. */
export function direction(place: Float32Array, triangle: Int32Array, from: number, to: number, nx: number, ny: number, nz: number): [number, number, number] | null {
  if (triangle[from] < 0 || triangle[to] < 0) return null
  let x = place[to * 3] - place[from * 3]
  let y = place[to * 3 + 1] - place[from * 3 + 1]
  let z = place[to * 3 + 2] - place[from * 3 + 2]
  const d = x * nx + y * ny + z * nz
  x -= d * nx
  y -= d * ny
  z -= d * nz
  const l = Math.hypot(x, y, z)
  return l > 1e-7 ? [x / l, y / l, z / l] : null
}

/** Kept between calls: the clothes of one person take thousands of blurs, and clearing away their arrays took as long as the sums. */
let scratch = new Float32Array(0)

/** Blur that wraps around the limb, with a radius around it and one along it, in cells. */
export function blur(src: Float32Array, columns: number, rows: number, radius: number, tall = radius): Float32Array {
  let now = src
  if (scratch.length < src.length) scratch = new Float32Array(src.length)
  const across = scratch
  const out = new Float32Array(src.length)
  const reach = Math.min(radius, (columns - 1) >> 1)
  const sums = new Float64Array(columns)
  for (let pass = 0; pass < 2; pass++) {
    for (let o = 0; o < src.length; o += columns) {
      let sum = now[o]
      for (let k = 1; k <= reach; k++) sum += now[o + k] + now[o + columns - k]
      let next = reach + 1 < columns ? reach + 1 : 0
      let last = columns - reach
      if (last === columns) last = 0
      for (let c = 0; c < columns; c++) {
        across[o + c] = sum / (2 * reach + 1)
        sum += now[o + next] - now[o + last]
        if (++next === columns) next = 0
        if (++last === columns) last = 0
      }
    }
    sums.fill(0)
    let n = 0
    for (let r = 0; r < Math.min(rows, tall); r++, n++) for (let c = 0; c < columns; c++) sums[c] += across[r * columns + c]
    for (let r = 0; r < rows; r++) {
      if (r + tall < rows) {
        const o = (r + tall) * columns
        for (let c = 0; c < columns; c++) sums[c] += across[o + c]
        n++
      }
      if (r - tall - 1 >= 0) {
        const o = (r - tall - 1) * columns
        for (let c = 0; c < columns; c++) sums[c] -= across[o + c]
        n--
      }
      const o = r * columns
      for (let c = 0; c < columns; c++) out[o + c] = sums[c] / n
    }
    now = out
  }
  return now
}
