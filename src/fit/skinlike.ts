/**
 * Cloth in the colour of skin: a salmon coat in warm light counts as a bare hip for the network that names things, and the
 * coat would be missing all the way around the body there. Skin and cloth meet at an edge, but this goes on without one.
 */
import { linearToLab, srgbToLinear, type Plane } from '@/core/image'
import type { ClassMap, View } from '@/photo/types'

/** Shares from which on a pixel may be such cloth, and from which on it surely is cloth. */
const MAYBE = 0.2
const SURE = 0.5
/** Largest difference (Lab) to the cloth from which it goes on. */
const ONE = 7
/** Share of a patch that has to be reached from cloth, and the most of its rim that may be skin on an arm or beyond the trunk. */
const REACHED = 0.8
const BARE = 0.03
/** The least patch that matters, in square metres. */
const LEAST = 0.0004

export interface Skinlike {
  view: Pick<View, 'size' | 'image' | 'classes'>
  mask: Plane
  /** 1 where the pixel lies on the trunk or in front of the legs between the knees and the chest. */
  place: Uint8Array
  /** Pixels per metre. */
  scale: number
}

/** The classes with such patches as clothes. */
export function skinlikeCloth({ view: { size, image, classes }, mask, place, scale }: Skinlike): ClassMap {
  const { bodySkin, clothes, other } = classes
  const n = size * size
  const lab = (i: number) => linearToLab(srgbToLinear(image.data[i * 4] / 255), srgbToLinear(image.data[i * 4 + 1] / 255), srgbToLinear(image.data[i * 4 + 2] / 255))
  const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot((a[0] - b[0]) * 0.5, a[1] - b[1], a[2] - b[2])
  const skin = (i: number) => bodySkin.data[i] > MAYBE && mask.data[i] > 0.5
  const seen = new Uint8Array(n)
  let out: { skin: Float32Array; cloth: Float32Array } | null = null
  for (let start = 0; start < n; start++) {
    if (seen[start] || !place[start] || !skin(start)) continue
    const patch = [start]
    seen[start] = 1
    let bare = 0
    for (let q = 0; q < patch.length; q++)
      for (const j of [patch[q] - 1, patch[q] + 1, patch[q] - size, patch[q] + size]) {
        if (j < 0 || j >= n || seen[j] === 1 || !skin(j)) continue
        // hands, a neckline and bare legs go on beyond the trunk
        if (!place[j]) bare++
        else {
          seen[j] = 1
          patch.push(j)
        }
      }
    if (patch.length < LEAST * scale * scale || bare > BARE * Math.sqrt(patch.length) * 4) continue
    // from what is cloth rather than skin the colour goes on as slowly as light changes
    const tone = new Map<number, number[]>()
    const queue: number[] = []
    for (const i of patch)
      if (clothes.data[i] + other.data[i] > SURE) {
        tone.set(i, [...lab(i)])
        queue.push(i)
      }
    const mine = new Set(patch)
    for (let q = 0; q < queue.length; q++) {
      const from = tone.get(queue[q]) ?? [0, 0, 0]
      for (const j of [queue[q] - 1, queue[q] + 1, queue[q] - size, queue[q] + size]) {
        if (!mine.has(j) || tone.has(j)) continue
        const here = lab(j)
        if (apart(here, from) > ONE) continue
        tone.set(j, from.map((v, k) => v + (here[k] - v) * 0.1))
        queue.push(j)
      }
    }
    if (queue.length < REACHED * patch.length) continue
    out ??= { skin: bodySkin.data.slice(), cloth: clothes.data.slice() }
    for (const i of patch) {
      out.cloth[i] += out.skin[i]
      out.skin[i] = 0
    }
  }
  return out ? { ...classes, bodySkin: { ...bodySkin, data: out.skin }, clothes: { ...clothes, data: out.cloth } } : classes
}
