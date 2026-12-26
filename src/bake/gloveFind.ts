/**
 * Whether the photo shows hands in gloves, and which of its pixels are glove. No network knows gloves: the one for hands finds
 * nothing, and the one for materials calls them clothes, as it does with a pocket or a sleeve that hides the hand. A glove
 * differs from those: it has the shape of a hand, so what looks like it ends a few centimetres beyond the knuckles in every direction
 * but that of the arm.
 */
import { SIDES, type Side } from '@/body/skeleton'
import { boxBlur, linearToLab, morph, percentile, plane, type Plane } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import type { Cover } from '@/photo/covers'
import type { Reading, View } from '@/photo/types'
import { CLOTH, HAIR, OTHER, SKIN, type Shot } from './shot'
import { average } from './texels'

/** Width of a cell in metres. */
const CELL = 0.0025
/** Half the width of the picture around a hand, and how far from the knuckles anything still belongs to the hand, in metres. */
const AROUND = 0.2
const LONGEST = 0.15
/** Half the width of a hand with its thumb, in metres. */
const BESIDE = 0.065
/** Cells: half the width of what is too thin for a finger, and the margin around a glove. */
const SLIM = 2
const MARGIN = 2
/** Cells over which colours are averaged, and by how much a sleeve has to be more like a cell than the glove is. */
const CALM = 1
const LEAD = 1.5
/** The pose network has to be this sure of a hand. */
const SURE = 0.3
/** From this share on the network is sure of skin: the jaw behind a hand. */
const SURELY = 0.75
/** Radius of the middle of a hand, from which its colour is taken. */
const HEART = 0.018
/**
 * How much a colour differs from that of the glove at most, and from the skin at least. Light and shade count less than the hue.
 * Once one glove is known the other is told more finely from the clothes behind it.
 */
const LIKE = 9
const FINER = [7, 5, 3.5, 3, 2.5]
const UNLIKE = 18
const LIGHTNESS = 0.45
/** A jumper or a skirt behind a glove can have its hue: then lightness counts in full, once nothing else tells where the glove ends. */
const ALL_OF_IT = 1
/**
 * On dark skin black and brown leather are near its colour. Then it takes both networks to tell: the one for materials sees cloth
 * and no skin all over the middle of the hand, and the one for hands, which finds dark hands as well as light ones, finds none.
 */
const CLOTH_FOR_SURE = 0.85
const NO_SKIN = 0.06
const UNLIKE_THEN = 1.5
/**
 * Leather may also pass for a thing that is carried. Without this much skin in the middle of the hand, and when no network sees a hand, its
 * shape has to tell.
 */
const SOME_SKIN = 0.1
/**
 * Share of a pixel that has to belong to the person when what looks like the glove goes on without end otherwise: at night the
 * street behind somebody may be as dark as black leather.
 */
const PERSON = 0.35
/** Square metres that a gloved hand covers in the photo, seen from its edge and from its back. */
const AREA = [0.0025, 0.028]
/** Share of the directions in which something that looks like the glove may go on without end. */
const OPEN = 0.12
/** Directions around a hand that are looked at. */
const WAYS = 64
/** The hand reaches at least this far beyond the wrist, in metres. */
const BEYOND = 0.03

export interface Glove {
  side: Side
  /** Top left corner of the cells and their size in pixels of the detail image. */
  x: number
  y: number
  step: number
  /** 1 where the photo shows the glove. */
  mask: Plane
  /** Its middle colour as it is in the photo. */
  lab: Vec3
}

export interface Gloves {
  /** The gloves that the photo shows, one or two. A hand that it hides wears the same. */
  seen: Glove[]
  /** 1 at pixels of the detail image that show a glove. */
  at: Cover
}

export const labDistance = (a: ArrayLike<number>, b: ArrayLike<number>, lightness = LIGHTNESS) => Math.hypot((a[0] - b[0]) * lightness, a[1] - b[1], a[2] - b[2])

interface Judged {
  glove: Glove | null
  /** The photo shows this hand bare. */
  bare: boolean
}

export interface GloveInput {
  reading: Pick<Reading, 'pose' | 'hands' | 'head' | 'detail'>
  shot: Shot
  /** Pixels of the photo per metre at the person. */
  metre: number
}

/** Null when no hand wears a glove, and also when one of them is seen without: people wear two. */
export function findGloves(input: GloveInput): Gloves | null {
  const skin = skinOf(input)
  if (!skin) return null
  let judged = SIDES.map((side) => judge(input, side, skin))
  const known = judged.find(({ glove }) => glove)?.glove
  if (known) judged = judged.map((hand, k) => (hand.glove || hand.bare ? hand : judge(input, SIDES[k], skin, known.lab)))
  const seen = judged.flatMap(({ glove }) => (glove ? [glove] : []))
  if (!seen.length || judged.some(({ bare }) => bare)) return null
  return { seen, at: (px, py) => Math.max(...seen.map((glove) => shows(glove, px, py))) }
}

/** The view with gloves for hands: to everything that reads the clothes, a hand in a glove is a hand before them and no part of them. */
export function withHands(view: View, { x, y, scale }: Pick<Reading['detail'], 'x' | 'y' | 'scale'>, { at }: Gloves): View {
  const { crop, size, classes } = view
  const { bodySkin, clothes, other } = classes
  const [skin, cloth, things] = [bodySkin, clothes, other].map((p) => p.data.slice())
  const k = (2 * crop.half) / size
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      if (!at(((i + 0.5) * k + crop.cx - crop.half - x) * scale, ((j + 0.5) * k + crop.cy - crop.half - y) * scale)) continue
      const o = j * size + i
      skin[o] += cloth[o] + things[o]
      cloth[o] = things[o] = 0
    }
  return { ...view, classes: { ...classes, bodySkin: { ...bodySkin, data: skin }, clothes: { ...clothes, data: cloth }, other: { ...other, data: things } } }
}

const shows = ({ x, y, step, mask }: Glove, px: number, py: number) => {
  const [i, j] = [Math.floor((px - x) / step), Math.floor((py - y) / step)]
  return i >= 0 && j >= 0 && i < mask.width && j < mask.height ? mask.data[j * mask.width + i] : 0
}

/** Middle colour of the face, as Lab. */
function skinOf({ reading: { head } }: GloveInput): Vec3 | null {
  const { classes, image } = head
  const labs: Vec3[] = []
  const rgb = new Float32Array(3)
  for (let y = 0; y < head.size; y += 4)
    for (let x = 0; x < head.size; x += 4) {
      if (classes.faceSkin.data[y * head.size + x] < 0.8) continue
      average(image, x + 0.5, y + 0.5, 1, rgb)
      labs.push(linearToLab(rgb[0], rgb[1], rgb[2]))
    }
  return labs.length < 30 ? null : middleOf(labs)
}

const middleOf = (labs: Vec3[]) => [0, 1, 2].map((c) => percentile(labs.map((lab) => lab[c]), 0.5)) as Vec3

/** Looks at one hand. */
function judge({ reading: { pose, hands, detail }, shot, metre }: GloveInput, side: Side, skin: Vec3, pair?: Vec3): Judged {
  const nothing: Judged = { glove: null, bare: false }
  const k = side === 'l' ? 0 : 1
  const [wrist, pinky, index] = [15, 17, 19].map((id) => pose[id + k])
  if (Math.min(wrist.visibility, pinky.visibility, index.visibility) < SURE) return nothing
  const scale = detail.scale
  const place = ({ x, y }: { x: number; y: number }) => [(x - detail.x) * scale, (y - detail.y) * scale]
  const [root, a, b] = [wrist, pinky, index].map(place)
  const knuckles = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const { image } = shot
  if (knuckles[0] < 0 || knuckles[1] < 0 || knuckles[0] >= image.width || knuckles[1] >= image.height) return nothing

  const step = Math.max(1, CELL * metre * scale)
  const size = 2 * Math.ceil((AROUND * metre * scale) / step) + 1
  const [x, y] = knuckles.map((v) => v - (size / 2) * step)
  const cell = (step / scale) / metre
  const [labs, share, inside] = [new Float32Array(size * size * 3), new Float32Array(size * size * 4), new Uint8Array(size * size)]
  const [rgb, material] = [new Float32Array(3), new Float32Array(4)]
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const [px, py] = [x + (i + 0.5) * step, y + (j + 0.5) * step]
      if (px < 0 || py < 0 || px >= image.width || py >= image.height) continue
      const at = j * size + i
      inside[at] = 1
      average(image, px, py, step, rgb)
      labs.set(linearToLab(rgb[0], rgb[1], rgb[2]), at * 3)
      shot.material(px, py, material)
      share.set(material, at * 4)
    }

  // the grain of leather is no change of colour
  const calm = [0, 1, 2].map((c) => boxBlur({ width: size, height: size, data: Float32Array.from(inside, (_, at) => labs[at * 3 + c]) }, CALM).data)

  const middle = size / 2
  const far = (at: number) => Math.hypot((at % size) + 0.5 - middle, Math.floor(at / size) + 0.5 - middle) * cell
  let heart: number[] = []
  for (let at = 0; at < inside.length; at++) if (inside[at] && far(at) < HEART) heart.push(at)
  if (heart.length < 20) return nothing
  const mean = (kind: number, of: readonly number[]) => of.reduce((sum, at) => sum + share[at * 4 + kind], 0) / of.length
  const lab = (at: number) => [calm[0][at], calm[1][at], calm[2][at]] as Vec3
  // the marks of a hand that no network knows are off by some centimetres, but once one glove is known the other is next to them
  const beside = pair && !hands[side] && labDistance(middleOf(heart.map(lab)), pair) > LIKE
  if (beside) {
    const alike = Array.from(inside.keys()).filter((at) => inside[at] && far(at) < BESIDE && share[at * 4 + SKIN] < SOME_SKIN && labDistance(lab(at), pair) < 0.5 * LIKE)
    if (alike.length > heart.length) heart = alike
  }
  const own = middleOf(heart.map(lab))
  const unlike = labDistance(own, skin)
  const limit = !hands[side] && mean(CLOTH, heart) > CLOTH_FOR_SURE && mean(SKIN, heart) < NO_SKIN ? UNLIKE_THEN : UNLIKE
  if (mean(SKIN, heart) > 0.5 && (hands[side] || unlike < limit)) return { glove: null, bare: true }
  if (unlike < limit || mean(SKIN, heart) > 0.5 || mean(HAIR, heart) > 0.5 || (mean(OTHER, heart) > 0.4 && (hands[side] || mean(SKIN, heart) > SOME_SKIN)) || (pair && labDistance(own, pair) > 1.5 * LIKE)) return nothing

  // the arm comes from the wrist: what looks like the glove on that side is a sleeve
  const reach = Math.hypot(knuckles[0] - root[0], knuckles[1] - root[1])
  const back = [(root[0] - knuckles[0]) / reach, (root[1] - knuckles[1]) / reach]
  const wristAt = reach / scale / metre + 0.01
  const sleeve: Vec3[] = []
  for (let at = 0; at < inside.length; at++) {
    const [dx, dy] = [(at % size) + 0.5 - middle, Math.floor(at / size) + 0.5 - middle]
    const along = (dx * back[0] + dy * back[1]) * cell - wristAt
    if (inside[at] && along > 0.01 && along < 0.05 && Math.abs(dx * back[1] - dy * back[0]) * cell < 0.025) sleeve.push(lab(at))
  }
  // black gloves in a black sleeve are only told by their place
  const cloth = sleeve.length > 20 ? middleOf(sleeve) : null
  const other = cloth && labDistance(cloth, own) > 0.4 * LIKE ? cloth : null
  const isLike = (at: number, like: number, person: boolean, lightness: number) => {
    if (person && share[at * 4] + share[at * 4 + 1] + share[at * 4 + 2] + share[at * 4 + 3] < PERSON) return false
    const here = lab(at)
    const off = labDistance(here, own, lightness)
    return off < like && share[at * 4 + SKIN] < SURELY && !(other && labDistance(here, other, lightness) < off - LEAD)
  }
  const usual = (pair ? [LIKE, ...FINER] : [LIKE]).flatMap((like) => [[like, false, LIGHTNESS], [like, true, LIGHTNESS]] as const)
  for (const [like, person, lightness] of [...usual, [LIKE, true, ALL_OF_IT] as const]) {
    const mask = plane(size, size)
    grow(mask, heart.filter((at) => isLike(at, like, person, lightness)), (at) => inside[at] > 0 && far(at) < 0.98 * AROUND && isLike(at, like, person, lightness))
    // without threads of shade that run on from it, and what they lead to
    const solid = morph(morph(morph(mask, 1), -SLIM - 1), SLIM)
    const whole = plane(size, size)
    grow(whole, heart.filter((at) => solid.data[at] > 0), (at) => solid.data[at] > 0)
    const open = new Uint8Array(WAYS)
    let [area, beyond] = [0, 0]
    for (let at = 0; at < whole.data.length; at++) {
      if (!whole.data[at]) continue
      const [dx, dy] = [(at % size) + 0.5 - middle, Math.floor(at / size) + 0.5 - middle]
      const d = Math.hypot(dx, dy) * cell
      if (d > LONGEST) open[Math.min(WAYS - 1, Math.floor((Math.atan2(dy, dx) / (2 * Math.PI) + 0.5) * WAYS))] = 1
      // cut off behind the wrist, across the arm
      const along = (dx * back[0] + dy * back[1]) * cell
      if (d > LONGEST || along > wristAt || Math.abs(dx * back[1] - dy * back[0]) * cell > BESIDE) {
        whole.data[at] = 0
        continue
      }
      area += cell * cell
      beyond = Math.max(beyond, -along)
    }
    const ways = Array.from(open, (is, n) => ({ is, turn: ((n + 0.5) / WAYS - 0.5) * 2 * Math.PI })).filter(({ turn }) => Math.cos(turn) * back[0] + Math.sin(turn) * back[1] < 0.45)
    const ends = ways.filter(({ is }) => is).length / ways.length
    if (ends < OPEN && area > AREA[0] && area < AREA[1] && beyond > BEYOND - (beside ? reach / scale / metre : 0)) return { glove: { side, x, y, step, mask: morph(whole, MARGIN), lab: own }, bare: false }
  }
  return nothing
}

/** Spreads a mask from its first cells to all that hang together with them. */
function grow({ width, data }: Plane, front: number[], joins: (at: number) => boolean): void {
  for (const at of front) data[at] = 1
  while (front.length) {
    const at = front.pop()!
    const i = at % width
    for (const next of [i > 0 ? at - 1 : -1, i < width - 1 ? at + 1 : -1, at - width, at + width]) {
      if (next < 0 || next >= data.length || data[next] || !joins(next)) continue
      data[next] = 1
      front.push(next)
    }
  }
}
