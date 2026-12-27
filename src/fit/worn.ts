/**
 * Tidies what the networks say about clothes before anything is measured. They know a person by typical looks: thin
 * tights count as bare legs and a bag held in the hand as part of a coat. The fitted body and the colours of the
 * photo know better.
 */
import { BONES, TWISTS } from '@/body/skeleton'
import { linearToLab, srgbToLinear, type Plane } from '@/core/image'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'
import type { ClassMap, View } from '@/photo/types'
import { signedDistance, type OutlinePoint } from './evidence'
import { skinlikeCloth } from './skinlike'
import { backpackStraps, strapAbove } from './strap'

/** Which limb each pixel of a view belongs to. Around the body it is the nearest one. */
export const TORSO = 1
export const ARM_L = 2
export const ARM_R = 3

const ARM = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/
/** Limb per skin bone. */
export const LIMB = Uint8Array.from([...BONES, ...TWISTS.map(([name]) => name)], (name) => (!ARM.test(name) ? TORSO : name.endsWith('_l') ? ARM_L : ARM_R))

export interface Worn {
  /** The view with corrected classes. */
  view: View
  /** Outline of the person without what they carry. */
  mask: Plane
  /** 1 where something is carried, with a small margin: neither cloth nor its outline can be measured there. */
  carried: Uint8Array
  /** Limb per pixel, 0 far from the body. */
  limbs: Uint8Array
}

export interface WornInput {
  view: View
  mask: Plane
  /** Camera for the pixels of the view. */
  camera: PhotoCamera
  /** Skin points in camera space with their triangles, resting heights, and bones. */
  points: Float32Array
  triangles: Uint32Array
  height: (vertex: number) => number
  bones: ArrayLike<number>
  /** Heights at rest of the crotch and of the shoulders. */
  crotch: number
  shoulder: number
}

export function readWorn(input: WornInput): Worn {
  const { view, camera, points, triangles, bones } = input
  const { size } = view
  const seen = renderDepth(projectPoints(camera, points), triangles, size, size)
  const limb = new Uint8Array(size * size)
  const high = new Float32Array(size * size).fill(-1)
  for (let i = 0; i < limb.length; i++) {
    const t = seen.triangle[i]
    if (t < 0) continue
    const v = triangles[t * 3]
    limb[i] = LIMB[bones[v * 4]]
    high[i] = input.height(v)
  }
  const inside = limb.slice()
  let depth = 0
  let count = 0
  for (const v of seen.inverse.data)
    if (v > 0) {
      depth += 1 / v
      count++
    }
  /** Pixels per metre at the distance of the person. */
  const scale = (camera.focal * count) / Math.max(1e-6, depth)
  widen(limb, high, size, Math.round(0.3 * scale))
  const place = Uint8Array.from(limb, (l, i) => (l === TORSO && high[i] > 0.3 * input.crotch && high[i] < input.crotch + 0.7 * (input.shoulder - input.crotch) ? 1 : 0))
  const named = skinlikeCloth({ view: { ...view, classes: withoutBackground(view.classes, input.mask, inside) }, mask: input.mask, place, scale })
  const classes = legwear({ ...input, view: { ...view, classes: named } }, inside, high, limb, scale)
  const carried = carriedThings({ ...view, classes }, input, inside, high, scale, named, heldThings(view, input.mask, inside, scale))
  if (!carried) return { view: { ...view, classes }, mask: input.mask, carried: new Uint8Array(size * size), limbs: limb }
  const street = besideThings(view.classes, input.mask, inside, carried, scale)
  const without = (p: Plane, bags: boolean): Plane => ({ ...p, data: p.data.map((v, i) => ((bags && carried[i]) || street[i] ? 0 : v)) })
  const { clothes, other, bodySkin } = classes
  return { view: { ...view, classes: { ...classes, clothes: without(clothes, true), other: without(other, true), bodySkin: without(bodySkin, false) } }, mask: { ...input.mask, data: input.mask.data.map((v, i) => ((carried[i] && !inside[i]) || street[i] ? 0 : v)) }, carried, limbs: limb }
}

/** Below this share of all classes together a pixel shows none of the person. */
const NOBODY = 0.5
/** How far the avatar may be wider than the person, and how far the street beside a bag goes on, in metres. */
const WIDER = 0.05
const BESIDE = 0.12

/**
 * 1 where the street shows between somebody and the bag they carry: whoever cuts people out takes it along with the bag, and a
 * skirt would be as wide as the two together. `classes` are those of the network itself, before anybody doubted them.
 */
export function besideThings({ hair, bodySkin, faceSkin, clothes, other }: Pick<ClassMap, 'hair' | 'bodySkin' | 'faceSkin' | 'clothes' | 'other'>, mask: Plane, inside: Uint8Array, carried: Uint8Array, scale: number): Uint8Array {
  const size = mask.width
  const out = new Uint8Array(carried.length)
  const deep = signedDistance({ ...mask, data: Float32Array.from(inside, (v) => (v ? 1 : 0)) }).data
  let front: number[] = []
  for (let i = 0; i < out.length; i++) if (carried[i]) front.push(i)
  for (let ring = 0; ring < BESIDE * scale && front.length; ring++) {
    const next: number[] = []
    for (const i of front)
      for (const j of [i - 1, i + 1, i - size, i + size]) {
        if (j < 0 || j >= out.length || out[j] || carried[j] || !(mask.data[j] > 0) || deep[j] < -WIDER * scale) continue
        if (hair.data[j] + bodySkin.data[j] + faceSkin.data[j] + clothes.data[j] + other.data[j] > NOBODY) continue
        out[j] = 1
        next.push(j)
      }
    front = next
  }
  return out
}

/** Half the width of the thinnest thing that is held flat against the body, in metres, and how much of it has to be that far from its border, in square metres: belts are thinner. */
const [FLAT, CORE] = [0.03, 0.001]
/** Least share of the border of such a thing that lies against clothes, and against a hand. Holes between arm and body lie against the street. */
const [ON_CLOTH, IN_HAND] = [0.3, 0.02]
/** Least difference in colour (Lab) from most of the clothes beside it. */
const DIFFERENT = 12
/** How much closer than to the clothes a colour has to be to the thing, how many pixels of both are asked, and from where on the network is sure of cloth. */
const [LIKE, SAMPLES, SURE] = [0.6, 60, 0.85]
/** How far the thing may go on behind the hand, and how far from the wrist a sleeve reaches, in metres. */
const [BEHIND, CUFF] = [0.12, 0.015]

/**
 * A laptop, a folder or a book under the arm: the network that names things has no word for it and says `background`, in the
 * middle of the person. Anything there that lies on clothes of another colour and is held by a hand is carried.
 */
export function heldThings({ size, classes: { hair, bodySkin, faceSkin, clothes, other }, image }: Pick<View, 'size' | 'classes' | 'image'>, mask: Plane, inside: Uint8Array, scale: number): number[] {
  const n = size * size
  const seen = new Uint8Array(n)
  const nobody = (i: number) => mask.data[i] > 0.6 && hair.data[i] + bodySkin.data[i] + faceSkin.data[i] + clothes.data[i] + other.data[i] < NOBODY
  const reach = Math.max(2, Math.round(0.012 * scale))
  const found: number[] = []
  for (let start = 0; start < n; start++) {
    if (seen[start] || !inside[start] || !nobody(start)) continue
    const island = [start]
    seen[start] = 1
    for (let q = 0; q < island.length; q++)
      for (const j of [island[q] - 1, island[q] + 1, island[q] - size, island[q] + size]) {
        if (j < 0 || j >= n || seen[j] || !nobody(j)) continue
        seen[j] = 1
        island.push(j)
      }
    if (thickOf(island, size, Math.max(1, Math.round(FLAT * scale))).length < CORE * scale * scale) continue
    const own = new Set(island)
    let [edge, cloth, apartFrom] = [0, 0, 0]
    const beside: number[] = []
    const hands: number[] = []
    for (const i of island)
      for (const d of [-1, 1, -size, size]) {
        if (own.has(i + d)) continue
        edge++
        const [out, back] = [i + d * reach, i - d * reach]
        if (!(mask.data[out] > 0.5)) continue
        if (bodySkin.data[out] > 0.5) hands.push(out)
        else if (clothes.data[out] > 0.6) {
          cloth++
          beside.push(out)
          if (apart(labAt({ image }, out), labAt({ image }, own.has(back) ? back : i)) > DIFFERENT) apartFrom++
        }
      }
    if (cloth > ON_CLOTH * edge && apartFrom > 0.5 * cloth && hands.length > IN_HAND * edge) found.push(...whole(island, own, beside, hands))
  }
  return found

  /** The rest of the thing, which the network may take for cloth: what looks like it and not like the clothes `beside` it, and what stands out behind the hand. */
  function whole(island: number[], own: Set<number>, beside: number[], hands: number[]): number[] {
    const some = (all: number[]) => all.filter((_, k) => k % Math.ceil(all.length / SAMPLES) === 0).map((i) => labAt({ image }, i))
    const [thing, cloth] = [some(island), some(beside)]
    const nearest = (c: number[], all: number[][]) => all.reduce((least, d) => Math.min(least, apart(c, d)), Infinity)
    const alike = (i: number) => {
      if (!(mask.data[i] > 0.3) || bodySkin.data[i] > 0.4 || hair.data[i] > 0.4 || clothes.data[i] > SURE) return false
      const here = labAt({ image }, i)
      return nearest(here, thing) < LIKE * nearest(here, cloth)
    }
    const out = [...island]
    let front = island
    for (let ring = 0; ring < OVER * scale && front.length; ring++) {
      const next: number[] = []
      for (const i of front)
        for (const j of [i - 1, i + 1, i - size, i + size]) {
          if (j < 0 || j >= n || own.has(j) || !alike(j)) continue
          own.add(j)
          next.push(j)
        }
      out.push(...next)
      front = next
    }
    // sleeves end at the wrist and are hardly wider than it: what stands out beside the hand is the other end of the thing
    const far = Math.round(BEHIND * scale)
    const [x0, y0] = [middle(hands.map((i) => i % size)), middle(hands.map((i) => Math.floor(i / size)))]
    const deep = signedDistance({ ...mask, data: Float32Array.from(inside, (v) => (v ? 1 : 0)) }).data
    for (let y = Math.max(0, y0 - far); y <= Math.min(size - 1, y0 + far); y++)
      for (let x = Math.max(0, x0 - far); x <= Math.min(size - 1, x0 + far); x++) {
        const i = y * size + x
        if (deep[i] > CUFF * scale && !own.has(i) && mask.data[i] > 0.3 && bodySkin.data[i] < 0.4 && Math.hypot(x - x0, y - y0) < far) out.push(i)
      }
    return out
  }
}

/** Continues limbs and heights outwards, ring by ring. */
function widen(limb: Uint8Array, high: Float32Array, size: number, rings: number): void {
  let front: number[] = []
  for (let i = 0; i < limb.length; i++) if (limb[i]) front.push(i)
  for (let ring = 0; ring < rings && front.length; ring++) {
    const next: number[] = []
    for (const i of front) {
      const x = i % size
      for (const j of [x > 0 ? i - 1 : -1, x < size - 1 ? i + 1 : -1, i - size, i + size]) {
        if (j < 0 || j >= limb.length || limb[j]) continue
        limb[j] = limb[i]
        high[j] = high[i]
        next.push(j)
      }
    }
    front = next
  }
}

/** From this share of all classes together on, a pixel tells which of them it is. */
const FAINT = 0.08

/**
 * Smooth leggings on a grey road can look like background to the network that names things, while the one that cuts people
 * out knows better. Where both the outline and the fitted body say that there is somebody, the other classes share the whole pixel.
 */
export function withoutBackground(classes: ClassMap, mask: Plane, inside: Uint8Array): ClassMap {
  const names = ['hair', 'bodySkin', 'faceSkin', 'clothes', 'other'] as const
  const { width: size } = mask
  const out = names.map((name) => classes[name].data.slice())
  const total = (i: number) => out.reduce((sum, data) => sum + data[i], 0)
  const open = new Uint8Array(mask.data.length)
  let front: number[] = []
  for (let i = 0; i < open.length; i++) {
    if (!inside[i] || !(mask.data[i] > 0.6)) continue
    const all = total(i)
    if (all < FAINT) open[i] = 1
    else {
      if (all < 0.95) for (const data of out) data[i] /= all
      front.push(i)
    }
  }
  while (front.length) {
    const next: number[] = []
    for (const i of front)
      for (const j of [i - 1, i + 1, i - size, i + size]) {
        if (!open[j]) continue
        open[j] = 0
        for (const data of out) data[j] = data[i]
        next.push(j)
      }
    front = next
  }
  const planes = Object.fromEntries(names.map((name, k) => [name, { ...classes[name], data: out[k] }])) as Pick<ClassMap, (typeof names)[number]>
  return { ...classes, ...planes, background: { ...classes.background, data: classes.background.data.map((v, i) => (inside[i] && mask.data[i] > 0.6 ? 0 : v)) } }
}

const labAt = ({ image }: Pick<View, 'image'>, i: number) => {
  const c = [0, 1, 2].map((k) => srgbToLinear(image.data[i * 4 + k] / 255))
  return linearToLab(c[0], c[1], c[2])
}

const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0
const middleLab = (labs: number[][]) => [0, 1, 2].map((k) => middle(labs.map((l) => l[k])))
/** How different two colours look; light and shade count less than the hue. */
const apart = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * 0.5, a[1] - b[1], a[2] - b[2])

/** Height of the bands in which legs are judged, in metres. */
const BAND = 0.03

/** How far the colour of a leg lies from that of the face where it wears something, and where it may do so (Lab). */
const DRESSED = 24
const DOUBTFUL = 17
/** Longest stretch in bands that legwear does not end in: a knee shines through sheer tights. */
const SHINES = 4

/**
 * Which bands of the legs wear something, from how `far` each lies from the face in colour (null where nothing of it is seen), or null
 * when the legs are bare. A shadow or a graze is no reason to dress a leg. Sheer tights are doubtful everywhere, and clear in many places.
 */
export function dressedBands(far: (number | null)[]): boolean[] | null {
  const all = far.filter((d) => d !== null).length
  const more = (limit: number) => far.filter((d) => d !== null && d > limit).length
  const sure = more(DRESSED)
  if (sure < Math.max(3, 0.6 * all) && (sure < Math.max(3, 0.4 * all) || more(DOUBTFUL) < 0.9 * all)) return null
  const worn = far.map((d) => d !== null && d > DOUBTFUL)
  // nobody wears them in patches
  let last = -1
  worn.forEach((is, k) => {
    if (!is) return
    if (last >= 0 && k - last <= SHINES + 1) worn.fill(true, last, k)
    last = k
  })
  return worn
}

/** Legs in a colour far from that of the face wear something, however much they look like legs. */
function legwear({ view, crotch }: WornInput, inside: Uint8Array, high: Float32Array, limb: Uint8Array, scale: number): ClassMap {
  const { classes, size } = view
  const { bodySkin, faceSkin } = classes
  const skin: number[][] = []
  const step = Math.max(1, Math.round(scale * 0.003))
  const bands = Math.ceil(crotch / BAND) + 1
  const legs = Array.from({ length: bands }, () => [] as number[][])
  const bandOf = (i: number) => Math.min(bands - 1, Math.max(0, Math.floor(high[i] / BAND)))
  for (let y = 0; y < size; y += step)
    for (let x = 0; x < size; x += step) {
      const i = y * size + x
      if (faceSkin.data[i] > 0.8) skin.push(labAt(view, i))
      else if (bodySkin.data[i] > 0.4 && inside[i] === TORSO && high[i] >= 0 && high[i] < crotch) legs[bandOf(i)].push(labAt(view, i))
    }
  if (skin.length < 30) return classes
  const face = middleLab(skin)
  const worn = dressedBands(legs.map((labs) => (labs.length > 6 ? apart(middleLab(labs), face) : null)))
  if (!worn) return classes
  const clothes = classes.clothes.data.slice()
  const bare = bodySkin.data.slice()
  for (let i = 0; i < bare.length; i++) {
    if (limb[i] !== TORSO || high[i] < 0 || high[i] >= crotch || !(bare[i] > 0)) continue
    const b = bandOf(i)
    if (!worn[b]) continue
    clothes[i] += bare[i]
    bare[i] = 0
  }
  return { ...classes, bodySkin: { ...bodySkin, data: bare }, clothes: { ...classes.clothes, data: clothes } }
}

/** Largest difference in colour between the tail of a jacket and the cloth above it. */
const TAIL = 12

/** Share of the width of such a tail above which the jacket shows, and the share of a bag that hangs beside the body. */
const ALL = 0.5
const HANGS = 0.5
/** Half the width of something solid in metres, and the least area of the middle of a bag in square metres. Outlines are neither. */
const SOLID = 0.014
const BAG = 0.0025
/** Less than this is no thing but a doubt about the pattern of a scarf, in square metres. */
const SCRAP = 0.00015

/** The pixels of an island that lie well inside of it. */
function thickOf(island: number[], size: number, half: number): number[] {
  const all = new Set(island)
  return island.filter((i) => [half, half * size, half * (size + 1), half * (size - 1)].every((d) => all.has(i - d) && all.has(i + d)))
}

/** How much of a place has to be cloth for the network, and how far its colour may lie from that of the sure cloth it goes on from (Lab). */
const DOUBT = 0.25
const ONE = 9

/**
 * The panel of a coat beside a shopping bag, or a sheer blouse: the network is not sure about them, and what is half `other` would tie
 * the bag to the clothes and take them away with it. Cloth goes on from where it is sure as long as its colour does. Beside the body it
 * has to be cloth rather than anything else, because a black bag hangs beside black trousers as well.
 */
export function sameCloth(view: Pick<View, 'size' | 'classes' | 'image'>, mask: Plane, inside: Uint8Array): Uint8Array {
  const { size, classes: { clothes, other } } = view
  const n = size * size
  const out = new Uint8Array(n)
  const tone = new Float32Array(n * 3)
  const queue: number[] = []
  for (let i = 0; i < n; i++) {
    if (!(clothes.data[i] > 0.8) || other.data[i] > 0.15 || !(mask.data[i] > 0.5)) continue
    out[i] = 1
    tone.set(labAt(view, i), i * 3)
    queue.push(i)
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]
    for (const j of [i - 1, i + 1, i - size, i + size]) {
      if (j < 0 || j >= n || out[j] || !(clothes.data[j] > DOUBT) || !(mask.data[j] > 0.3) || (!inside[j] && clothes.data[j] < other.data[j])) continue
      const here = labAt(view, j)
      if (apart(here, [tone[i * 3], tone[i * 3 + 1], tone[i * 3 + 2]]) > ONE) continue
      out[j] = 1
      // the colour changes slowly along the cloth, and at once where something else begins
      for (let k = 0; k < 3; k++) tone[j * 3 + k] = tone[i * 3 + k] + (here[k] - tone[i * 3 + k]) * 0.08
      queue.push(j)
    }
  }
  return out
}

/** Least share of a loose piece of cloth that has to hang beside the body. */
const ASIDE = 0.5

/**
 * What the network takes for cloth, but hangs beside the body, touches the `carried` things and nothing that is worn: the rest of a
 * bag. `reach` is how far apart in pixels two things may be to touch each other.
 */
export function looseCloth(view: Pick<View, 'size' | 'classes'>, mask: Plane, inside: Uint8Array, carried: Uint8Array, reach: number): number[] {
  const { size, classes: { clothes } } = view
  const n = size * size
  const seen = carried.slice()
  const islands: number[][] = []
  for (let start = 0; start < n; start++) {
    if (seen[start] || !(clothes.data[start] > 0.5) || !(mask.data[start] > 0.3)) continue
    const island = [start]
    seen[start] = 1
    for (let q = 0; q < island.length; q++)
      for (const j of [island[q] - 1, island[q] + 1, island[q] - size, island[q] + size]) {
        if (j < 0 || j >= n || seen[j] || !(clothes.data[j] > 0.5) || !(mask.data[j] > 0.3)) continue
        seen[j] = 1
        island.push(j)
      }
    islands.push(island)
  }
  const main = islands.reduce((a, b) => (b.length > a.length ? b : a), [])
  return islands.filter((island) => {
    if (island === main || island.filter((i) => !inside[i]).length < ASIDE * island.length) return false
    return island.some((i) => [i - reach, i + reach, i - reach * size, i + reach * size].some((j) => carried[j]))
  }).flat()
}

/** Bags, ropes and other things that are neither worn on the feet nor around the neck. `before` are the classes without tights, which would tie a bag beside them to the clothes, `held` the pixels of things that have no class of their own. */
export function carriedThings(view: Pick<View, 'size' | 'classes' | 'image'>, { mask, crotch, shoulder }: Pick<WornInput, 'mask' | 'crotch' | 'shoulder'>, inside: Uint8Array, high: Float32Array, scale: number, before: ClassMap = view.classes, held: number[] = []): Uint8Array | null {
  const { size, classes } = view
  const { other, clothes, bodySkin, hair } = classes
  const n = size * size
  const done = new Uint8Array(n)
  const out = new Uint8Array(n)
  const foot = 0.3 * crotch
  const neck = crotch + 0.78 * (shoulder - crotch)
  const straps: number[] = []
  const worn = sameCloth(view, mask, inside)
  let any = false
  for (let start = 0; start < n; start++) {
    if (done[start] || worn[start] || !(other.data[start] > 0.4) || !(mask.data[start] > 0.3)) continue
    const island = [start]
    done[start] = 1
    let low = 0
    let up = 0
    let free = 0
    for (let q = 0; q < island.length; q++) {
      const i = island[q]
      if (!inside[i]) free++
      if (high[i] >= 0 && high[i] < foot) low++
      if (high[i] > neck) up++
      for (const j of [i - 1, i + 1, i - size, i + size]) {
        if (j < 0 || j >= n || done[j] || worn[j] || !(other.data[j] > 0.25)) continue
        done[j] = 1
        island.push(j)
      }
    }
    // shoes, and headphones or scarves that lie around the neck as a whole
    if (low > 0.4 * island.length || up > 0.75 * island.length || island.length < SCRAP * scale * scale) continue
    // a dark corner of a jacket is no bag: it looks like the cloth beside it
    const own = middleLab(island.filter((_, k) => k % 7 === 0).map((i) => labAt(view, i)))
    const beside: number[][] = []
    const reach = Math.round(0.03 * scale)
    const tops = new Map<number, number>()
    for (const i of island) tops.set(i % size, Math.min(tops.get(i % size) ?? i, i))
    for (let k = 0; k < island.length; k += 5)
      for (const d of [-reach, reach, -reach * size, reach * size]) {
        const j = island[k] + d
        if (j >= 0 && j < n && inside[j] && clothes.data[j] > 0.7) beside.push(labAt(view, j))
      }
    // the tail of a jacket hangs beside trousers of another colour, and goes on what is above all of it: above a bag there is only its strap
    const alike = [...tops.values()].filter((i) => i >= reach * size && clothes.data[i - reach * size] > 0.7 && apart(own, labAt(view, i - reach * size)) < TAIL).length
    if (alike > ALL * tops.size) continue
    // a black bag also hangs beside black trousers, but away from the body
    const solid = thickOf(island, size, Math.max(1, Math.round(SOLID * scale)))
    const large = solid.length > BAG * scale * scale
    if (beside.length > 20 && apart(own, middleLab(beside)) < 15 && !(large && free > HANGS * island.length)) continue
    any = true
    const bag = island.slice()
    for (const i of island) out[i] = 1
    // the rest of the thing: what hangs beside the body and is not clearly something else
    for (let q = 0; q < island.length; q++)
      for (const j of [island[q] - 1, island[q] + 1, island[q] - size, island[q] + size]) {
        if (j < 0 || j >= n || out[j] || worn[j] || inside[j] || !(mask.data[j] > 0.3) || bodySkin.data[j] > 0.4 || hair.data[j] > 0.4) continue
        if (clothes.data[j] > 0.85 && other.data[j] < 0.08) continue
        out[j] = 1
        done[j] = 1
        island.push(j)
      }
    // it must not run away along the soft outline of the person
    const half = Math.max(1, Math.round(SOLID * scale))
    const near = new Set<number>()
    for (const i of thickOf(island, size, half)) for (let y = -2 * half; y <= 2 * half; y += 2) for (let x = -2 * half; x <= 2 * half; x += 2) near.add(i + y * size + x)
    for (const i of island.slice(bag.length)) if (![0, 1, size, size + 1].some((d) => near.has(i - d) || near.has(i + d))) out[i] = 0
    if (!large) continue
    const top = Math.max(0, Math.floor(high.findIndex((h, i) => inside[i] === TORSO && h > 0 && h < shoulder + OVER) / size))
    straps.push(...strapAbove(view, bag, own, top, scale))
  }
  straps.push(...backpackStraps(view, inside, (i) => shoulder - high[i], scale))
  if (!any && !straps.length && !held.length) return null
  for (const i of straps) out[i] = 1
  for (const i of looseCloth({ size, classes: before }, mask, inside, out, Math.round(0.02 * scale))) out[i] = 1
  creep(view, out, inside, scale)
  clothBehind(view, out, inside, worn, BAG * scale * scale)
  for (const i of held) out[i] = 1
  // a margin of about a centimetre, because the border between the classes is soft
  for (let round = 0; round < Math.max(2, Math.round(0.008 * scale)); round++) {
    const before = out.slice()
    for (let i = size; i < n - size; i++) if (!before[i] && (before[i - 1] || before[i + 1] || before[i - size] || before[i + size])) out[i] = 1
  }
  return out
}

/** Width of the boxes in which colours are counted (Lab), and how much more often than beside the body one has to be found in front of it. */
const BOX = 6
const MORE = 2.5

/**
 * Shopping bags in both hands make the network doubt the tails and sleeves of the coat behind them. What goes on from sure cloth in
 * its colour is cloth, if the things that hang beside the body do not have that colour: `out` gives it back.
 */
export function clothBehind(view: Pick<View, 'size' | 'image' | 'classes'>, out: Uint8Array, inside: Uint8Array, worn: Uint8Array, least: number): void {
  const { size, classes: { clothes } } = view
  const box = (c: number[]) => c.map((v) => Math.round(v / BOX)).join()
  const counts = [new Map<string, number>(), new Map<string, number>()]
  const total = [0, 0]
  for (let i = 0; i < out.length; i++) {
    if (!out[i]) continue
    const side = inside[i] ? 1 : 0
    const name = box(labAt(view, i))
    counts[side].set(name, (counts[side].get(name) ?? 0) + 1)
    total[side]++
  }
  // a strap or a bag wholly in front of the body tells nothing about its colours
  if (total[0] < least || total[1] < least) return
  const mine = (c: number[]) => (counts[1].get(box(c)) ?? 0) / total[1] > (MORE * (counts[0].get(box(c)) ?? 0)) / total[0]
  const tone = new Map<number, number[]>()
  const queue: number[] = []
  const step = (i: number, from: number[]) => {
    for (const j of [i - 1, i + 1, i - size, i + size]) {
      if (j < 0 || j >= out.length || !out[j] || tone.has(j) || !(inside[j] || clothes.data[j] > DOUBT)) continue
      const here = labAt(view, j)
      if (apart(here, from) > ONE || !mine(here)) continue
      tone.set(j, from.map((v, k) => v + (here[k] - v) * 0.08))
      queue.push(j)
    }
  }
  for (let i = 0; i < out.length; i++) if (worn[i] && !out[i]) step(i, labAt(view, i))
  for (let q = 0; q < queue.length; q++) step(queue[q], tone.get(queue[q]) ?? [0, 0, 0])
  for (const i of queue) out[i] = 0
  // buttons and zips in it do not stay behind
  const seen = new Uint8Array(out.length)
  for (const start of queue.flatMap((i) => [i - 1, i + 1, i - size, i + size])) {
    if (start < 0 || start >= out.length || !out[start] || seen[start]) continue
    const island = [start]
    seen[start] = 1
    for (let q = 0; q < island.length; q++)
      for (const j of [island[q] - 1, island[q] + 1, island[q] - size, island[q] + size]) {
        if (j < 0 || j >= out.length || !out[j] || seen[j]) continue
        seen[j] = 1
        island.push(j)
      }
    if (island.length < 0.1 * least) for (const i of island) out[i] = 0
  }
}

/** How far a bag may reach over the clothes without being named, and how far beyond that they are themselves, in metres. */
const OVER = 0.06

/** The part of a carried thing that lies over the clothes looks like it and not like the clothes behind it. */
function creep(view: Pick<View, 'size' | 'classes' | 'image'>, out: Uint8Array, inside: Uint8Array, scale: number): void {
  const { size, classes: { clothes } } = view
  const step = Math.max(1, Math.round(0.004 * scale))
  const reach = Math.round(OVER * scale)
  for (const way of [1, -1])
    for (let y = 0; y < size; y++)
      for (let x = 1; x < size - 1; x++) {
        const i = y * size + x
        if (!out[i] || out[i + way] || !inside[i + way] || clothes.data[i + way] < 0.5) continue
        const at = (d: number) => i + way * d
        const inRow = (d: number) => x + way * d >= 0 && x + way * d < size
        const things = [1, 2, 3, 4, 5].map((k) => k * step).filter((d) => inRow(-d) && out[at(-d)]).map((d) => labAt(view, at(-d)))
        const behind = [0, 1, 2, 3, 4].map((k) => reach + k * step).filter((d) => inRow(d) && clothes.data[at(d)] > 0.7).map((d) => labAt(view, at(d)))
        if (things.length < 3 || behind.length < 3) continue
        const [thing, cloth] = [middleLab(things), middleLab(behind)]
        if (apart(thing, cloth) < 6) continue
        for (let d = 1, other = 0; d < reach && inRow(d) && other < 3; d++) {
          const here = labAt(view, at(d))
          if (apart(here, thing) < 0.8 * apart(here, cloth)) {
            for (let e = d - other; e <= d; e++) out[at(e)] = 1
            other = 0
          } else other++
        }
      }
}

/** Materials are below this number; limbs count in steps of it in the outline of the clothes. */
const STEP = 8

/** The outline without carried things. Its materials also tell the limb: read them with `limbAnd`. */
export function outlineOfClothes(outline: OutlinePoint[], { carried, limbs, view: { size } }: Worn): OutlinePoint[] {
  return outline.flatMap((p) => {
    const at = Math.min(size - 1, Math.max(0, Math.round(p.y - p.ny * 3))) * size + Math.min(size - 1, Math.max(0, Math.round(p.x - p.nx * 3)))
    return carried[at] ? [] : [{ ...p, material: p.material + STEP * limbs[at] }]
  })
}

/** Links points only with their own limb: a hand beside the hip is the edge of the sleeve, not of the trousers. */
export const limbAnd = (limbOf: Uint8Array, accept: (material: number, vertex: number) => boolean) => (code: number, vertex: number): boolean => {
  const limb = Math.floor(code / STEP)
  return (!limb || !limbOf[vertex] || limb === limbOf[vertex]) && accept(code % STEP, vertex)
}

/** Limb per point of a skinned surface, 0 where two of them meet. */
export function limbsOf(bones: ArrayLike<number>, weights: ArrayLike<number>): Uint8Array {
  return Uint8Array.from({ length: weights.length / 4 }, (_, v) => {
    const share = [0, 0, 0, 0]
    for (let k = v * 4; k < v * 4 + 4; k++) share[LIMB[bones[k]]] += weights[k]
    const most = share.indexOf(Math.max(...share))
    return share[most] > 0.85 ? most : 0
  })
}
