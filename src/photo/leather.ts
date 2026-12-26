/**
 * Tan leather that was taken for skin. The network that tells skin from cloth goes by colour, and calls brown shoes bare feet.
 * But leather is far more orange than the skin of the same person, and hands, face and ankles show what that looks like.
 */
import { byteToLinear, gaussianBlur, type Plane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { ClassMap, PosePoint, View } from './types'

/** The marks of ankle, heel, toes and knee on either side. */
const FEET = [[27, 29, 31, 25], [28, 30, 32, 26]]
/** How sure the network has to be of a heel and of toes. */
const SURE = 0.4
/** Metres around the line from heel to toes in which nearly all is shoe, and around the marks of a foot in which any of it lies. */
const SOLE = 0.045
const REACH = 0.1
/** Metres above the heel between which an ankle is bare over a low shoe. */
const ANKLE = [0.1, 0.3]
/**
 * Distance of two hues, in logs of red and blue over green, from which on they are no shades of one thing: against the ankle right
 * above the shoe, and against skin elsewhere, which may lie in another light.
 */
const APART = [0.4, 0.55]
/** So many pixels have to show each of them, and this share of a shoe has to be called skin. */
const ENOUGH = 60
const TAKEN = 0.2
/** Metres over which leather is told from skin together. */
const TOGETHER = 0.006
/** Share of the lower part of a shoe that may still seem to be skin when the shoe is closed: its shine has no hue. Between straps there is more. */
const SHINE = 0.2
const EPS = 0.004

type Hue = [red: number, blue: number]
type Spot = [x: number, y: number]

/** The classes of the body with the leather of shoes as cloth, or null when there is nothing to mend. */
export function leatherIn({ crop, size, image, matte, classes }: Pick<View, 'crop' | 'size' | 'image' | 'matte' | 'classes'>, pose: PosePoint[], pixelsPerMetre: number): ClassMap | null {
  const k = size / (2 * crop.half)
  const metre = pixelsPerMetre * k
  const at = (mark: number): Spot => [(pose[mark].x - crop.cx + crop.half) * k, (pose[mark].y - crop.cy + crop.half) * k]
  const feet = FEET.filter(([, heel, toes]) => Math.min(pose[heel].visibility, pose[toes].visibility) > SURE).map((marks) => marks.map(at))
  if (!feet.length) return null
  const { bodySkin, faceSkin, clothes } = classes
  const hueAt = (i: number): Hue => {
    const [r, g, b] = [0, 1, 2].map((c) => byteToLinear(image.data[i * 4 + c]) + EPS)
    return [Math.log(r / g), Math.log(b / g)]
  }
  /** Pixels to the marks of a foot, and to the line from its heel to its toes. */
  const [reach, soles] = [0, 1].map(() => new Float32Array(size * size).fill(Infinity))
  const [low, ankles, rest]: number[][] = [[], [], []]
  let all = 0
  for (let y = 0, i = 0; y < size; y++)
    for (let x = 0; x < size; x++, i++) {
      if (matte.data[i] < 0.5) continue
      let bare = false
      for (const [ankle, heel, toes, knee] of feet) {
        soles[i] = Math.min(soles[i], toLine(x, y, heel, toes))
        reach[i] = Math.min(reach[i], soles[i], toLine(x, y, ankle, heel), toLine(x, y, ankle, toes))
        bare ||= toLine(x, y, ankle, knee) < 0.06 * metre && Math.hypot(x - heel[0], y - heel[1]) > ANKLE[0] * metre && Math.hypot(x - heel[0], y - heel[1]) < ANKLE[1] * metre
      }
      if (soles[i] < SOLE * metre) all++
      if (bodySkin.data[i] + faceSkin.data[i] < 0.85 || matte.data[i] < 0.9 || image.data[i * 4 + 1] < 24) continue
      if (soles[i] < SOLE * metre) low.push(i)
      else if (bare) ankles.push(i)
      else if (reach[i] > 2 * REACH * metre) rest.push(i)
    }
  const usual = (list: number[]): Hue | null => {
    if (list.length < ENOUGH) return null
    const hues = list.map(hueAt)
    return [0, 1].map((c) => hues.map((h) => h[c]).sort((a, b) => a - b)[hues.length >> 1]) as Hue
  }
  const [shoe, leg, skin] = [usual(low), usual(ankles), usual(rest)]
  const own = leg ?? skin
  if (!shoe || !own || low.length < TAKEN * all || Math.hypot(shoe[0] - own[0], shoe[1] - own[1]) < APART[leg ? 0 : 1]) return null

  // how far each pixel is on the way from skin to leather
  const way = [shoe[0] - own[0], shoe[1] - own[1]]
  const long = way[0] ** 2 + way[1] ** 2
  const [some, sum] = [0, 1].map((): Plane => ({ width: size, height: size, data: new Float32Array(size * size) }))
  for (let i = 0; i < size * size; i++) {
    if (reach[i] > REACH * metre || bodySkin.data[i] < 0.05) continue
    const hue = hueAt(i)
    some.data[i] = bodySkin.data[i]
    sum.data[i] = bodySkin.data[i] * Math.min(1.2, Math.max(-0.2, ((hue[0] - own[0]) * way[0] + (hue[1] - own[1]) * way[1]) / long))
  }
  const sigma = Math.max(0.7, TOGETHER * metre)
  const [weight, mean] = [some, sum].map((p) => gaussianBlur(p, sigma).data)
  const leather = (i: number) => smoothstep(0.35, 0.65, mean[i] / Math.max(1e-6, weight[i]))
  const closed = low.reduce((sum, i) => sum + 1 - leather(i), 0) < SHINE * all
  const [less, more] = [bodySkin, clothes].map((p) => ({ ...p, data: p.data.slice() }))
  for (let i = 0; i < size * size; i++) {
    if (!some.data[i]) continue
    const moved = bodySkin.data[i] * Math.max(leather(i), closed ? smoothstep(SOLE, 0.6 * SOLE, soles[i] / metre) : 0)
    less.data[i] -= moved
    more.data[i] += moved
  }
  return { ...classes, bodySkin: less, clothes: more }
}

/** Distance of a place to the line between two others. */
function toLine(x: number, y: number, [ax, ay]: Spot, [bx, by]: Spot): number {
  const [dx, dy] = [bx - ax, by - ay]
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / Math.max(1e-6, dx * dx + dy * dy)))
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}
