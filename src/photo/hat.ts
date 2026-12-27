/**
 * Finds a hat, a cap or a beanie in the photo. The class network has no word for them: it calls them things, clothes, or
 * even background, while the network of the outline is sure that they belong to the person. So what counts is the place:
 * whatever lies on the head above the brows, inside the outline, and is neither skin nor hair. People without a hat have
 * nothing there but a thin rim of doubt.
 */
import { components, gaussianBlur, morph, plane, samplePlane, type Plane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { Cover } from './covers'
import type { Crop, Detail, FaceResult, PosePoint, Reading, View } from './types'

export interface Hat {
  /** 1 on the hat, 0 beside it, on the pixels of the head view. */
  mask: Plane
  /** The view in which it was found. */
  view: Pick<View, 'crop' | 'size'>
  /** Pixels of the head view to a millimetre of the head. */
  unit: number
  /** Something is worn on the head, but the photo does not show enough of its outline to copy it: `mask` is only roughly right. */
  rough?: true
}

/** The head in the picture: the root of the nose, the way down to the chin, and the distance of both. */
export interface HeadFrame {
  x: number
  y: number
  down: [number, number]
  tall: number
}

const [BRIDGE, CHIN, FOREHEAD] = [168, 152, 10]
/** The edges of the face beside the ears. */
const EARS = [234, 454]
/** From the bridge of the nose to the chin, in millimetres, and the same against the way from the eyes to the mouth. */
const TALL = 106
const DEEP = 1.62
/** How far down the face a hat may reach, how far a hat of cloth may, and where nothing but a hat can lie: 0 at the bridge of the nose, 1 at the chin. */
const LOWEST = 1.35
const CLOTH_LOWEST = 0.42
const ON_TOP = -0.42
/** Area on top of the head and width of the smallest hat, in units of the face. People without one stay below a tenth of both. */
const LEAST_AREA = 0.28
const LEAST_WIDTH = 0.8
/** A beanie pulled up from the forehead leaves only a narrow arch: then it is enough that it takes this share of the head just above the forehead. Nobody without a hat has more than a tenth. */
const LEAST_ARCH = 0.4
/** Share of the strip above the forehead, and of the top of a head without a face, that is neither hair nor skin when something covers it. Bare heads: 0.11 and 0.07. */
const [COVERED, TOPPED] = [0.25, 0.35]
/** Share of the places beside the cheeks that a hood covers. */
const HOODED = 0.55

/** The square around a head never grows by more than this. */
const MOST_ROOM = 1.9

/**
 * The square around the head, from the pose, made large enough for what the person wears on it: a high hat, or a head in
 * profile whose size the pose gets wrong. `matte` shows the person in the square `body`. Heads that fit keep their square.
 */
export function withRoom(head: Crop, matte: Plane, body: Crop): Crop {
  const k = matte.width / (2 * body.half)
  const heights: number[] = []
  for (let i = -4; i <= 4; i++) {
    // up from the middle of the head to where the person ends; a raised arm beside the head is not reached this way
    const x = (head.cx + (i / 10) * head.half - body.cx + body.half) * k
    let y = (head.cy - body.cy + body.half) * k
    while (y > 0 && samplePlane(matte, x, y) > 0.5) y--
    heights.push(head.cy - (y / k + body.cy - body.half))
  }
  heights.sort((a, b) => a - b)
  const high = heights[heights.length - 3]
  return high > head.half ? { ...head, half: Math.min(high * 1.06, head.half * MOST_ROOM) } : head
}

/** Where the head lies in a view, from the marks of the face or, for faces that turn away, from the pose. */
export function headFrame({ crop, size }: Pick<View, 'crop' | 'size'>, face: FaceResult | null, pose: PosePoint[]): HeadFrame | null {
  const k = size / (2 * crop.half)
  const at = (x: number, y: number): [number, number] => [(x - crop.cx + crop.half) * k, (y - crop.cy + crop.half) * k]
  let top: [number, number]
  let low: [number, number]
  if (face) {
    top = at(face.points[BRIDGE * 3], face.points[BRIDGE * 3 + 1])
    low = at(face.points[CHIN * 3], face.points[CHIN * 3 + 1])
  } else {
    if (pose.length < 11) return null
    const middle = (a: number, b: number) => at((pose[a].x + pose[b].x) / 2, (pose[a].y + pose[b].y) / 2)
    const [eyes, mouth] = [middle(2, 5), middle(9, 10)]
    top = eyes
    low = [eyes[0] + (mouth[0] - eyes[0]) * DEEP, eyes[1] + (mouth[1] - eyes[1]) * DEEP]
  }
  const tall = Math.hypot(low[0] - top[0], low[1] - top[1])
  // without a face there is nothing to check the pose with: a head that seems to lie on its side is more likely a mistake
  if (!face && low[1] - top[1] < 0.3 * tall) return null
  return tall > 12 ? { x: top[0], y: top[1], down: [(low[0] - top[0]) / tall, (low[1] - top[1]) / tall], tall } : null
}

/** What is worn on the head, measured where possible, otherwise at least that there is something. */
export const findHat = (view: View, face: FaceResult | null, pose: PosePoint[]): Hat | null => measured(view, face, pose) ?? guessed(view, face, headFrame(view, face, pose))

/** Judges only the place where every bare head has skin or hair, because the outline of the person is wrong there or the pose is. */
function guessed(view: View, face: FaceResult | null, frame: HeadFrame | null): Hat | null {
  if (frame && hooded(view, frame)) return null
  const { crop, size, classes, matte } = view
  const rest = (i: number) => 1 - classes.hair.data[i] - classes.faceSkin.data[i] - classes.bodySkin.data[i]
  const mask = plane(size, size)
  let [sum, n] = [0, 0]
  let unit: number
  if (face) {
    const k = size / (2 * crop.half)
    const at = (id: number) => [(face.points[id * 3] - crop.cx + crop.half) * k, (face.points[id * 3 + 1] - crop.cy + crop.half) * k]
    const [top, chin, ...ears] = [at(FOREHEAD), at(CHIN), at(EARS[0]), at(EARS[1])]
    const up = [top[0] - chin[0], top[1] - chin[1]]
    const tall = Math.hypot(...up)
    // on a head that looks aside the crown lies behind the forehead, not above it: in front of it there is only the wall
    const back = (((ears[0][1] + ears[1][1]) / 2 - top[1]) * up[0] - ((ears[0][0] + ears[1][0]) / 2 - top[0]) * up[1]) / (tall * tall)
    for (let d = 0; d <= 0.15; d += 0.02)
      for (let b = -0.15; b <= 0.151; b += 0.03) {
        const a = b + back * Math.min(1, 0.35 + 4 * d)
        const [x, y] = [Math.round(top[0] + up[0] * d - up[1] * a), Math.round(top[1] + up[1] * d + up[0] * a)]
        if (x < 0 || y < 0 || x >= size || y >= size) continue
        n++
        sum += rest(y * size + x)
      }
    if (!n || sum / n < COVERED) return null
    // a dome over the head, as far down as there is no skin
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const d = ((x - top[0]) * up[0] + (y - top[1]) * up[1]) / (tall * tall)
        const a = -((x - top[0]) * up[1] - (y - top[1]) * up[0]) / (tall * tall) - back
        const i = y * size + x
        if (Math.hypot(a / 0.5, (d + 0.2) / 0.62) < 1 && d > -0.35 && classes.faceSkin.data[i] < 0.6) mask.data[i] = 1
      }
    unit = tall / 180
  } else {
    // from the outline downwards, half the way to the middle of the head
    for (let x = 0; x < size; x++) {
      let y = size >> 1
      while (y > 0 && matte.data[y * size + x] > 0.5) y--
      const to = y + ((size >> 1) - y) * 0.45
      for (let q = y + 8; q < to; q++) {
        const i = q * size + x
        if (rest(i) > 0.5) mask.data[i] = 1
        if (Math.abs(x - size / 2) < size * 0.1) {
          sum += rest(i)
          n++
        }
      }
    }
    if (!n || sum / n < TOPPED) return null
    unit = size / 480
  }
  return { mask: gaussianBlur(mask, Math.max(1, unit * 1.5)), view: { crop, size }, unit, rough: true }
}

function measured(view: View, face: FaceResult | null, pose: PosePoint[]): Hat | null {
  const { classes, matte, size } = view
  const frame = headFrame(view, face, pose)
  if (!frame) return null
  const { down, tall } = frame
  const depth = (x: number, y: number) => ((x - frame.x) * down[0] + (y - frame.y) * down[1]) / tall
  const aside = (x: number, y: number) => ((x - frame.x) * down[1] - (y - frame.y) * down[0]) / tall
  const inside = (i: number) => matte.data[i] > 0.5

  const thing = plane(size, size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const d = depth(x, y)
      if (!inside(i) || d > LOWEST) continue
      const own = classes.hair.data[i] + classes.bodySkin.data[i] + classes.faceSkin.data[i]
      // further down cloth is a collar, a scarf or a shirt
      thing.data[i] = 1 - own - classes.clothes.data[i] * smoothstep(CLOTH_LOWEST, CLOTH_LOWEST + 0.35, d)
    }
  // thin bridges, such as the rim of doubt around hair or the arm of glasses, join nothing
  const thin = Math.max(1, tall * 0.035)
  const core = shrink(thing, thin)
  const { labels, list } = components(core, 0.5)
  const count = new Map<number, { area: number; from: number; to: number }>()
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const label = labels[y * size + x]
      const [d, a] = [depth(x, y), aside(x, y)]
      // a hat sits above the face and not beside the person
      if (!label || d > ON_TOP || Math.abs(a) > 1.1) continue
      const seen = count.get(label) ?? { area: 0, from: Infinity, to: -Infinity }
      count.set(label, { area: seen.area + 1, from: Math.min(seen.from, a), to: Math.max(seen.to, a) })
    }
  const chosen = new Set(list.map(({ id }) => id).filter((id) => {
    const seen = count.get(id)
    return seen && seen.area > 0.04 * tall * tall
  }))
  const all = [...chosen].map((id) => count.get(id)!)
  const area = all.reduce((sum, c) => sum + c.area, 0) / (tall * tall)
  const width = Math.max(...all.map((c) => c.to)) - Math.min(...all.map((c) => c.from))
  if (!all.length || hooded(view, frame)) return null
  if ((area < LEAST_AREA || width < LEAST_WIDTH) && !arched(labels, chosen, size, frame)) return null

  // back to the full size, but not beyond what is a thing
  const near = morph({ width: size, height: size, data: Float32Array.from(labels, (l) => (chosen.has(l) ? 1 : 0)) }, 2 * thin + 2)
  const rough = { width: size, height: size, data: near.data.map((v, i) => (v > 0.5 && thing.data[i] > 0.5 ? 1 : 0)) }
  return { mask: whole(rough, view, frame), view: { crop: view.crop, size }, unit: tall / TALL }
}

/** What is left of a mask when a border of so many pixels goes. */
function shrink(mask: Plane, radius: number): Plane {
  const out = morph({ ...mask, data: mask.data.map((v) => (v > 0.5 ? 0 : 1)) }, radius)
  return { ...out, data: out.data.map((v) => 1 - v) }
}

/** Whether the hat closes over the forehead from one side to the other, where every other head has hair or skin. */
function arched(labels: ArrayLike<number>, chosen: Set<number>, size: number, { x, y, down, tall }: HeadFrame): boolean {
  let [sum, n] = [0, 0]
  for (let d = -0.75; d < -0.54; d += 0.03)
    for (let a = -0.4; a < 0.41; a += 0.04) {
      const [px, py] = [Math.round(x + (down[0] * d + down[1] * a) * tall), Math.round(y + (down[1] * d - down[0] * a) * tall)]
      if (px < 0 || py < 0 || px >= size || py >= size) continue
      n++
      if (chosen.has(labels[py * size + px])) sum++
    }
  return n > 0 && sum / n > LEAST_ARCH
}

/** A hood goes on beside both cheeks. It belongs to the clothes. */
function hooded({ classes, matte, size }: View, { x, y, down, tall }: HeadFrame): boolean {
  const sides = [1, -1].map((side) => {
    let [sum, n] = [0, 0]
    for (let d = 0.45; d < 0.9; d += 0.05)
      for (let a = 0.55; a < 1; a += 0.05) {
        const [px, py] = [Math.round(x + (down[0] * d + down[1] * a * side) * tall), Math.round(y + (down[1] * d - down[0] * a * side) * tall)]
        if (px < 0 || py < 0 || px >= size || py >= size) continue
        n++
        if (matte.data[py * size + px] > 0.5) sum += classes.clothes.data[py * size + px]
      }
    return n ? sum / n : 0
  })
  return Math.min(...sides) > HOODED
}

/** Closes the gaps in which the network took a part of the hat for hair or skin: everything above it that still belongs to the person. */
function whole(mask: Plane, { matte, classes, size }: View, { down, tall, x: fx, y: fy }: HeadFrame): Plane {
  const reach = 0.1 * tall
  const closed = shrink(morph(mask, reach), reach)
  const filled = Float32Array.from(mask.data, (v, i) => (v > 0.5 || (closed.data[i] > 0.5 && matte.data[i] > 0.5) ? 1 : 0))
  // patches that have the hat on all sides, and not the face
  const rest = { width: size, height: size, data: filled.map((v, i) => (v < 0.5 && matte.data[i] > 0.5 ? 1 : 0)) }
  const { labels, list } = components(rest, 0.5)
  for (const { id, area } of list) {
    if (area > 1.2 * tall * tall) continue
    let [edge, hat, low] = [0, 0, 0]
    for (let y = 1; y < size - 1; y++)
      for (let x = 1; x < size - 1; x++) {
        const i = y * size + x
        if (labels[i] !== id) continue
        if (((x - fx) * down[0] + (y - fy) * down[1]) / tall > -0.3) low++
        for (const j of [i - 1, i + 1, i - size, i + size]) {
          if (labels[j] === id) continue
          edge++
          hat += filled[j]
        }
      }
    if (low < 0.2 * area && hat > 0.55 * edge) for (let i = 0; i < labels.length; i++) if (labels[i] === id) filled[i] = 1
  }
  // skin that is surely skin stays skin, however the gaps were closed
  for (let i = 0; i < filled.length; i++) if (mask.data[i] < 0.5 && classes.faceSkin.data[i] > 0.9 && closed.data[i] < 0.5) filled[i] = 0
  const soft = gaussianBlur({ width: size, height: size, data: filled }, Math.max(0.8, tall * 0.008))
  return soft
}

/** How much of the hat covers each pixel of the detail image, so many millimetres beyond its edge, or inside of it below zero. */
export function hatCover({ mask, view: { crop, size }, unit }: Hat, detail: Omit<Detail, 'image'>, beyond = 2): Cover {
  const wide = beyond > 0 ? morph(mask, Math.max(0.5, unit * beyond)) : beyond < 0 ? shrink(mask, Math.max(0.5, -unit * beyond)) : mask
  const k = size / (2 * crop.half)
  return (x, y) => {
    const [u, v] = [(x / detail.scale + detail.x - crop.cx + crop.half) * k, (y / detail.scale + detail.y - crop.cy + crop.half) * k]
    return u < 0 || v < 0 || u > size || v > size ? 0 : smoothstep(0.25, 0.6, samplePlane(wide, u, v))
  }
}

/** The same view with the hat as a part of the hair: it hides the head as hair does, and stands off it as far. */
export function hatAsHair(view: View, { mask, view: from }: Hat): View {
  const { size, crop, classes } = view
  const scale = from.size / (2 * from.crop.half)
  const share = new Float32Array(size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (((x + 0.5) / size) * 2 * crop.half + crop.cx - crop.half - from.crop.cx + from.crop.half) * scale
      const v = (((y + 0.5) / size) * 2 * crop.half + crop.cy - crop.half - from.crop.cy + from.crop.half) * scale
      if (u >= 0 && v >= 0 && u <= from.size && v <= from.size) share[y * size + x] = samplePlane(mask, u, v)
    }
  const names = ['background', 'hair', 'bodySkin', 'faceSkin', 'clothes', 'other'] as const
  const out = Object.fromEntries(names.map((name) => [name, { ...classes[name], data: classes[name].data.map((v, i) => v * (1 - share[i]) + (name === 'hair' ? share[i] : 0)) }])) as unknown as View['classes']
  return { ...view, classes: out }
}

/** A reading whose views take the hat for hair. */
export const readAsHair = (reading: Reading, hat: Hat): Reading => ({ ...reading, body: hatAsHair(reading.body, hat), head: hatAsHair(reading.head, hat) })
