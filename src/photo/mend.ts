/**
 * Parts of the person that the cut-out lacks. The network that separates people from what is behind them fails where both are
 * nearly equally bright: the raised arm of a black coat in front of a dark wall is gone, or a piece of it lies there alone. Where
 * the pose network sees a limb, and between such pieces and the rest, the photo itself decides anew.
 */
import { cluster } from '@/core/cluster'
import { boxBlur, byteToLinear, components, distanceTo, gaussianBlur, guidedFilter, linearToLab, plane, resizePlane, samplePlane, type Plane, type Rgba } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { PosePoint, View } from './types'

type Parts = Pick<View, 'crop' | 'size' | 'image' | 'matte' | 'classes'>
type Outline = Pick<View, 'matte' | 'classes'>
type Spot = [number, number]

/** The view is looked at on this many cells across. */
const CELLS = 512
/** The marks of each limb from the trunk outwards, and how far from its bones a sleeve or a trouser leg reaches, in metres. */
const LIMBS = [
  { marks: [11, 13, 15, 19], reach: 0.1 },
  { marks: [12, 14, 16, 20], reach: 0.1 },
  { marks: [23, 25, 27], reach: 0.14 },
  { marks: [24, 26, 28], reach: 0.14 },
]
/** Finger tips are so much further from the wrist than the mark at the root of the forefinger. */
const TIPS = 1.4
/** How sure the network has to be of a hand or a foot that the cut-out does not reach. */
const SEEN = 0.5
/** How sure the network has to be of both ends of a bone together, and the share of it that has to be in the cut-out. */
const SURE = 0.4
const WHOLE = 0.7
/** Share of the places at the end of that reach that may have the colours of the person, too. */
const SPILT = 0.35
/** Pieces beside the person count from this size on, in square metres, and up to this many metres away. */
const PIECE = 0.0012
const APART = 0.13
/** What the network of the classes takes for the background as surely as this is no part of the person, whatever its colours: someone else, or a shadow on a wall. */
const BEHIND = 0.85
/** Looks are compared with those of the person and of the background within so many metres. */
const AROUND = 0.25
const SAMPLES = 3000
const KINDS = 7
/** Colours of one kind differ at least so much, in Lab, and the logarithms of their textures. */
const NOISE = 2.2
const ROUGH = 0.45
/** What nobody expects still has this chance. */
const ODD = 1e-7
/** So many cells have to show how something looks. */
const ENOUGH = 200
/** How strongly neighbours of the same colour belong together, and gaps between them that are closed, in metres. */
const TOGETHER = 1.6
const GAPS = 0.012

interface Looks {
  lab: Float32Array
  /** Logarithm of how much the lightness changes from pixel to pixel: cloth in focus is not as smooth as a street far behind it. */
  texture: Float32Array
}

/** The cut-out and the classes of the body and of the head with the lost parts, or null when nothing is missing. */
export function mendCutout(body: Parts, head: Parts, pose: PosePoint[], photo: { width: number; height: number }, pixelsPerMetre: number): { body: Outline; head: Outline } | null {
  const { crop, size, image } = body
  const n = Math.min(CELLS, size)
  /** Cells in a photo pixel, and in a metre. */
  const k = n / (2 * crop.half)
  const metre = k * pixelsPerMetre
  const cells = (data: Float32Array): Plane => ({ width: n, height: n, data })
  const matte = resizePlane(body.matte, n, n)
  const behind = resizePlane(body.classes.background, n, n).data
  const isIn = ({ x, y }: { x: number; y: number }) => x > 0 && y > 0 && x < photo.width && y < photo.height

  // limbs that the pose network sees and the cut-out does not
  const lost = LIMBS.map(({ marks, reach }) => {
    const at = marks.map((i): Spot => [(pose[i].x - crop.cx + crop.half) * k, (pose[i].y - crop.cy + crop.half) * k])
    if (at[3]) at[3] = [at[2][0] + (at[3][0] - at[2][0]) * TIPS, at[2][1] + (at[3][1] - at[2][1]) * TIPS]
    const bones = marks.slice(1).flatMap((mark, b) => (isIn(pose[marks[b]]) && isIn(pose[mark]) && pose[marks[b]].visibility + pose[mark].visibility > 2 * SURE ? [[at[b], at[b + 1]] as [Spot, Spot]] : []))
    return { reach: reach * metre, bones, gone: bones.filter((bone) => covered(matte, bone) < WHOLE) }
  }).filter(({ gone }) => gone.length)

  // pieces of the person that are not connected with the rest
  const parts = components(matte)
  if (!parts.list.length) return null
  const person = cells(Float32Array.from(parts.labels, (l) => (l === parts.list[0].id ? 1 : 0)))
  const toPerson = distanceTo(person).data
  const pieces = parts.list.slice(1).filter(({ area }) => area > PIECE * metre * metre).map(({ id, area }) => {
    let [gap, sure] = [Infinity, 0]
    parts.labels.forEach((l, i) => {
      if (l !== id) return
      gap = Math.min(gap, toPerson[i])
      sure += behind[i] / area
    })
    // a head above a white scarf is as good an example of this person as the rest
    if (sure < 0.5) parts.labels.forEach((l, i) => l === id && (person.data[i] = 1))
    return { id, gap, theirs: sure < BEHIND && gap < APART * metre }
  }).filter(({ theirs }) => theirs)
  if (!lost.length && !pieces.length) return null

  // where something may be missing, and how likely that is before looking at it
  const hope = new Float32Array(n * n).fill(-Infinity)
  const source = new Uint8Array(n * n)
  const offer = (i: number, value: number, from: number) => {
    if (matte.data[i] < 0.9 && value > hope[i]) [hope[i], source[i]] = [value, from]
  }
  const ways = lost.map(({ bones, reach }, from) => {
    const way = new Float32Array(n * n).fill(Infinity)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        if (!isIn({ x: (x + 0.5) / k + crop.cx - crop.half, y: (y + 0.5) / k + crop.cy - crop.half })) continue
        const i = y * n + x
        for (const bone of bones) way[i] = Math.min(way[i], fromBone(x + 0.5, y + 0.5, bone) / reach)
        if (way[i] < 1) offer(i, 1 - 3.5 * smoothstep(0.3, 1, way[i]), from)
      }
    return way
  })
  pieces.forEach(({ id, gap }, piece) => {
    const away = distanceTo(cells(Float32Array.from(parts.labels, (l) => (l === id ? 1 : 0)))).data
    for (let i = 0; i < away.length; i++) if (toPerson[i] + away[i] < gap + 0.05 * metre) offer(i, -0.5, lost.length + piece)
  })

  // what the person and the background look like around there
  const looks = looksOf(image, n)
  const open = Array.from(hope.keys()).filter((i) => hope[i] > -Infinity)
  const near = distanceTo(cells(hope.map((v) => (v > -Infinity ? 1 : 0)))).data
  const inside = distanceTo(cells(matte.data.map((v) => 1 - v)), 0.3).data
  const [bodySkin, faceSkin] = [body.classes.bodySkin, body.classes.faceSkin].map((p) => resizePlane(p, n, n).data)
  const [ours, others, skin, cloth]: number[][] = [[], [], [], []]
  for (let i = 0; i < near.length; i++) {
    const close = near[i] < AROUND * metre
    if (person.data[i] && matte.data[i] > 0.95 && inside[i] > 2) {
      if (close) ours.push(i)
      const bare = bodySkin[i] + faceSkin[i]
      if (bare > 0.85) skin.push(i)
      else if (bare < 0.15 && close) cloth.push(i)
    } else if (close && matte.data[i] < 0.05 && hope[i] === -Infinity && isIn({ x: ((i % n) + 0.5) / k + crop.cx - crop.half, y: (Math.floor(i / n) + 0.5) / k + crop.cy - crop.half })) others.push(i)
  }
  if (ours.length < ENOUGH || others.length < ENOUGH) return null
  const [isOurs, isOther] = [ours, others].map((list) => familiar(looks, list))
  const isSkin = skin.length > ENOUGH ? familiar(looks, skin) : null
  const isCloth = cloth.length > ENOUGH ? familiar(looks, cloth) : null

  // looks, bones, the network of the classes and the neighbours together
  const share = matte.data.slice()
  const odds = Float32Array.from(open, (i) => clamp(Math.max(isOurs(i), isSkin ? isSkin(i) - 1 : -Infinity) - isOther(i), -5, 5) + 3 * (0.75 - behind[i]) + hope[i])
  const beside = open.map((i) => [i % n > 0 ? i - 1 : i, i % n < n - 1 ? i + 1 : i, i >= n ? i - n : i, i < n * (n - 1) ? i + n : i])
  const bonds = Float32Array.from(open.flatMap((i, at) => beside[at].map((j) => (j === i ? 0 : alike(looks.lab, i, j)))))
  open.forEach((i, at) => (share[i] = 1 / (1 + Math.exp(-odds[at]))))
  for (let round = 0; round < 24; round++)
    for (let step = 0; step < open.length; step++) {
      const at = round % 2 ? step : open.length - 1 - step
      let pull = 0
      for (let b = 0; b < 4; b++) pull += bonds[at * 4 + b] * (2 * share[beside[at][b]] - 1)
      share[open[at]] = 1 / (1 + Math.exp(-odds[at] - TOGETHER * pull))
    }

  // a pattern has some colours of the background, too, and leather shines: such gaps are closed
  const found = closed(cells(share.map((v, i) => (v > 0.5 || matte.data[i] > 0.5 ? 1 : 0))), Math.round(GAPS * metre))
  // only what hangs together with the person belongs to them
  const whole = components(found)
  const kept = new Set([parts.list[0], ...pieces].map(({ id }) => whole.labels[parts.labels.indexOf(id)]))
  const added = open.filter((i) => matte.data[i] < 0.5 && kept.has(whole.labels[i]))
  const now = matte.data.map((v) => (v > 0.5 ? 1 : 0))
  for (const i of added) now[i] = 1
  // a limb has the shape of a limb: when everything around its bones looks like the person, it is the background that does
  const good = [...lost.map(({ gone }, from) => {
    const mine = added.filter((i) => source[i] === from)
    const rim = open.filter((i) => ways[from][i] > 0.75 && ways[from][i] < 1)
    return (
      mine.reduce((sum, i) => sum + behind[i], 0) < BEHIND * mine.length &&
      rim.filter((i) => now[i] && matte.data[i] < 0.5).length < SPILT * rim.length &&
      gone.some((bone) => covered(cells(now), bone) >= WHOLE)
    )
  }), ...pieces.map(() => true)]
  const mended = plane(n, n)
  const bare = plane(n, n)
  let count = 0
  for (const i of open) {
    if (!good[source[i]] || !now[i]) continue
    if (matte.data[i] < 0.5) count++
    mended.data[i] = 1
    bare.data[i] = isSkin && (!isCloth || isSkin(i) > isCloth(i)) ? 1 : 0
  }
  if (count < PIECE * metre * metre) return null

  const blur = 0.01 * metre
  const [soft, naked] = [mended, bare].map((p) => gaussianBlur(p, blur))
  for (let i = 0; i < naked.data.length; i++) naked.data[i] = soft.data[i] > 1e-3 ? naked.data[i] / soft.data[i] : 0
  const fine = resizePlane(mended, size, size)
  followEdges(image, fine, Math.max(2, Math.round((0.012 * metre * size) / n)))
  const lookup = (view: Parts): Outline => filled(view, (x, y) => {
    const [u, v] = [((x - crop.cx) / crop.half + 1) / 2, ((y - crop.cy) / crop.half + 1) / 2]
    if (u <= 0 || v <= 0 || u >= 1 || v >= 1) return NOTHING
    return [clamp((samplePlane(fine, u * size, v * size) - 0.15) / 0.7, 0, 1), samplePlane(naked, u * n, v * n)]
  })
  return { body: lookup(body), head: lookup(head) }
}

const NOTHING: [number, number] = [0, 0]

export type Box = [left: number, top: number, right: number, bottom: number]

/** The part of the photo that the cut-out fills, with room for the hands and feet that only the pose network sees. */
export function withLimbs(box: Box, pose: PosePoint[], photo: { width: number; height: number }, pixelsPerMetre: number): Box {
  let [left, top, right, bottom] = box
  for (const i of [13, 14, 15, 16, 19, 20, 25, 26, 27, 28, 31, 32]) {
    const { x, y, visibility } = pose[i]
    if (visibility < SEEN || x < 0 || y < 0 || x > photo.width || y > photo.height) continue
    const outside = Math.max(box[0] - x, x - box[2], box[1] - y, y - box[3])
    if (outside < 0.03 * pixelsPerMetre) continue
    const room = 0.1 * pixelsPerMetre
    ;[left, top, right, bottom] = [Math.min(left, x - room), Math.min(top, y - room), Math.max(right, x + room), Math.max(bottom, y + room)]
  }
  return [Math.max(left, Math.min(0, box[0])), Math.max(top, Math.min(0, box[1])), Math.min(right, Math.max(photo.width, box[2])), Math.min(bottom, Math.max(photo.height, box[3]))]
}

/** A view in which so much of each place is the person after all, and so much of that is bare skin. */
function filled(view: Parts, find: (x: number, y: number) => [share: number, bare: number]): Outline {
  const { size, crop } = view
  const copy = (p: Plane): Plane => ({ ...p, data: p.data.slice() })
  const matte = copy(view.matte)
  const [background, clothes, bodySkin] = [view.classes.background, view.classes.clothes, view.classes.bodySkin].map(copy)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const [share, bare] = find(((x + 0.5) / size) * 2 * crop.half + crop.cx - crop.half, ((y + 0.5) / size) * 2 * crop.half + crop.cy - crop.half)
      if (share <= matte.data[i]) continue
      const more = (share - matte.data[i]) / (1 - matte.data[i])
      matte.data[i] = share
      const free = background.data[i] * more
      background.data[i] -= free
      bodySkin.data[i] += free * bare
      clothes.data[i] += free * (1 - bare)
    }
  return { matte, classes: { ...view.classes, background, clothes, bodySkin } }
}

/** How likely the look of a cell is, learned from examples: a few kinds of colours, each with its own spread and texture. */
function familiar({ lab, texture }: Looks, examples: number[]): (cell: number) => number {
  const picked = Array.from({ length: Math.min(examples.length, SAMPLES) }, (_, i) => examples[Math.floor((i * examples.length) / Math.min(examples.length, SAMPLES))])
  const features = Float32Array.from(picked.flatMap((i) => [lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2]]))
  const { groups, centres } = cluster(features, picked.length, KINDS)
  const [count, rough, varied] = [0, 1, 2].map(() => new Float64Array(KINDS))
  const spread = new Float64Array(KINDS * 3)
  picked.forEach((cell, k) => {
    const g = groups[k]
    count[g]++
    rough[g] += texture[cell]
    for (let c = 0; c < 3; c++) spread[g * 3 + c] += (features[k * 3 + c] - centres[g * 3 + c]) ** 2
  })
  for (let g = 0; g < KINDS; g++) rough[g] /= Math.max(1, count[g])
  picked.forEach((cell, k) => (varied[groups[k]] += (texture[cell] - rough[groups[k]]) ** 2))
  const share = new Float64Array(KINDS)
  for (let g = 0; g < KINDS; g++) {
    varied[g] = ROUGH ** 2 + varied[g] / Math.max(1, count[g])
    let volume = (2 * Math.PI) ** 4 * varied[g]
    for (let c = 0; c < 3; c++) volume *= spread[g * 3 + c] = NOISE ** 2 + spread[g * 3 + c] / Math.max(1, count[g])
    share[g] = count[g] / picked.length / Math.sqrt(volume)
  }
  return (cell) => {
    let sum = ODD
    for (let g = 0; g < KINDS; g++) {
      let d = (texture[cell] - rough[g]) ** 2 / varied[g]
      for (let c = 0; c < 3; c++) d += (lab[cell * 3 + c] - centres[g * 3 + c]) ** 2 / spread[g * 3 + c]
      if (d < 60) sum += share[g] * Math.exp(-d / 2)
    }
    return Math.log(sum)
  }
}

/** 1 for equal colours, 0 for very different ones. */
function alike(lab: Float32Array, i: number, j: number): number {
  let d = 0
  for (let c = 0; c < 3; c++) d += (lab[i * 3 + c] - lab[j * 3 + c]) ** 2
  return Math.exp(-d / (2 * (3 * NOISE) ** 2))
}

function fromBone(x: number, y: number, [[ax, ay], [bx, by]]: [Spot, Spot]): number {
  const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / Math.max(1e-6, (bx - ax) ** 2 + (by - ay) ** 2), 0, 1)
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay))
}

/** Share of a bone that a cut-out shows. */
function covered({ width, height, data }: Plane, [a, b]: [Spot, Spot]): number {
  const steps = 16
  let sum = 0
  for (let s = 0; s <= steps; s++) {
    const [x, y] = [0, 1].map((c) => Math.floor(a[c] + ((b[c] - a[c]) * s) / steps))
    if (data[clamp(y, 0, height - 1) * width + clamp(x, 0, width - 1)] > 0.5) sum++
  }
  return sum / (steps + 1)
}

/** Closes gaps that are narrower than twice the radius, and holes that are no larger than that. */
function closed(from: Plane, radius: number): Plane {
  const { width, height } = from
  const wide: Plane = { width, height, data: distanceTo(from).data.map((d) => (d <= radius ? 1 : 0)) }
  const back = distanceTo({ width, height, data: wide.data.map((v) => 1 - v) }).data
  return { width, height, data: from.data.map((v, i) => (v || back[i] > radius ? 1 : 0)) }
}

/** Makes an outline follow the edges of the photo. Only the part of the image is looked at in which there is something. */
function followEdges(image: Rgba, outline: Plane, radius: number): void {
  const { width: w, height: h } = outline
  let [x0, y0, x1, y1] = [w, h, -1, -1]
  outline.data.forEach((v, i) => {
    if (v > 0) [x0, y0, x1, y1] = [Math.min(x0, i % w), Math.min(y0, Math.floor(i / w)), Math.max(x1, i % w), Math.max(y1, Math.floor(i / w))]
  })
  const room = 3 * radius
  ;[x0, y0, x1, y1] = [Math.max(0, x0 - room), Math.max(0, y0 - room), Math.min(w, x1 + room + 1), Math.min(h, y1 + room + 1)]
  if (x1 <= x0 || y1 <= y0) return
  const guide: Rgba = { width: x1 - x0, height: y1 - y0, data: new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4) }
  const part = plane(guide.width, guide.height)
  for (let y = y0; y < y1; y++) {
    guide.data.set(image.data.subarray((y * w + x0) * 4, (y * w + x1) * 4), (y - y0) * guide.width * 4)
    part.data.set(outline.data.subarray(y * w + x0, y * w + x1), (y - y0) * guide.width)
  }
  guidedFilter(guide, [part], radius, 1e-3)
  for (let y = y0; y < y1; y++) outline.data.set(part.data.subarray((y - y0) * guide.width, (y - y0 + 1) * guide.width), y * w + x0)
}

function looksOf(image: Rgba, n: number): Looks {
  const { width, height } = image
  const channels = [0, 1, 2].map((c) => {
    const p = plane(width, height)
    for (let i = 0; i < p.data.length; i++) p.data[i] = byteToLinear(image.data[i * 4 + c])
    return p
  })
  const level = plane(width, height)
  for (let i = 0; i < level.data.length; i++) level.data[i] = linearToLab(channels[0].data[i], channels[1].data[i], channels[2].data[i])[0]
  const mean = boxBlur(level, 1).data
  const square = boxBlur({ width, height, data: level.data.map((v) => v * v) }, 1).data
  const varied = resizePlane({ width, height, data: square.map((v, i) => Math.sqrt(Math.max(0, v - mean[i] * mean[i]))) }, n, n).data
  const [r, g, b] = channels.map((p) => resizePlane(p, n, n).data)
  const lab = new Float32Array(n * n * 3)
  for (let i = 0; i < n * n; i++) lab.set(linearToLab(r[i], g[i], b[i]), i * 3)
  return { lab, texture: varied.map((v) => Math.log(0.4 + v)) }
}
