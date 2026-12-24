/**
 * Long hair that runs down behind the back shows again beside the arms and the waist, in patches of a few pixels that the
 * networks take for background. They tell how long the hair is, so they are looked for here: pixels in the colours of the
 * hair, right beside the body, in front of surroundings that do not have these colours themselves.
 */
import type { PhotoHairInput, PhotoSurface } from '@/avatar/types'
import { byteToLinear, components, distanceTo, percentile, plane, type Plane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'

/** Metres from the body within which hair is looked for, and the ring that tells what the surroundings look like. */
const BESIDE = 0.04
const AROUND: readonly [number, number] = [0.06, 0.16]
/** Smallest patch that counts, in square metres. */
const PATCH = 0.00012

/** Width in metres of the rim of the person in which hair may have been taken for clothes. */
const RIM = 0.02
/** Longest way in metres that hair stays hidden between two patches. */
const GAP = 0.25

const BIAS = 0.004

/** Brightness and hue as logarithms. The bias keeps the hue of black pixels from being noise. */
function tone(image: ArrayLike<number>, i: number, out: number[]): number[] {
  const [r, g, b] = [byteToLinear(image[i * 4]) + BIAS, byteToLinear(image[i * 4 + 1]) + BIAS, byteToLinear(image[i * 4 + 2]) + BIAS]
  out[0] = Math.log(0.2126 * r + 0.7152 * g + 0.0722 * b)
  out[1] = Math.log(r / g)
  out[2] = Math.log(b / g)
  return out
}

/**
 * A gap between arm and trunk that hair fills is often read as part of the person. Beside clothes and skin of other colours
 * it still tells itself apart, so a rim of the person that looks like hair is no longer counted as body.
 */
function takeOutHair(own: Plane, matte: Plane, like: (i: number) => number, metre: number, top: number, low: number): void {
  const { width } = own
  const deep = distanceTo({ ...matte, data: matte.data.map((v) => 1 - v) }, 0.5)
  let dark = 0
  let body = 0
  const rim: number[] = []
  for (let y = top; y <= low; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (own.data[i] < 0.5) continue
      const k = like(i)
      if (deep.data[i] < RIM * metre) {
        if (k > 0.6) rim.push(i)
      } else {
        dark += k
        body++
      }
    }
  if (dark < body * 0.04) for (const i of rim) own.data[i] = 0
}

/** The same view with the hair that was missed beside the body, or the view itself when there is none. */
export function withHairBehind(input: PhotoHairInput, surface: PhotoSurface): PhotoSurface {
  const { view, camera, depth } = surface
  const { size, matte, classes } = view
  const joints = input.model.joints(input.posed)
  const far = -joints.spine_03[2]
  const metre = camera.focal / far
  const n = size * size
  const row = (y: number) => camera.cy - (camera.focal * y) / far
  const top = Math.max(1, Math.floor(row(joints.neck_01[1] + 0.02)))
  const low = Math.min(size - 1, Math.ceil(row(joints.pelvis[1] - 0.05)))
  if (top >= low) return surface

  // the colours of the hair near the shoulders, where it is about to disappear
  const lists: number[][] = [[], [], []]
  const t = [0, 0, 0]
  let covered = 0
  const shoulders = row(joints.neck_01[1] + 0.1)
  for (let y = Math.max(0, Math.floor(row(joints.head[1] + 0.06))); y < Math.min(size, row(joints.neck_01[1] - 0.12)); y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      if (classes.hair.data[i] * matte.data[i] < 0.8) continue
      if (y >= shoulders) covered++
      tone(view.image.data, i, t)
      for (let c = 0; c < 3; c++) lists[c].push(t[c])
    }
  // hair that ends above the shoulders is not behind them
  if (covered / metre ** 2 < 0.0006 || lists[0].length < 60) return surface
  const range = lists.map((l) => [percentile(l, 0.05), percentile(l, 0.95)])
  const slack = [0.5, 0.2, 0.28]
  const like = (i: number) => {
    tone(view.image.data, i, t)
    let k = 1
    for (let c = 0; c < 3; c++) {
      const off = Math.max(range[c][0] - (c ? 0 : 1) - t[c], t[c] - range[c][1], 0) / slack[c]
      k *= 1 - smoothstep(0.4, 1.6, off)
    }
    return k
  }

  const own: Plane = plane(size, size)
  for (let i = 0; i < n; i++) own.data[i] = matte.data[i] * (1 - classes.hair.data[i] * 0.9)
  takeOutHair(own, matte, like, metre, top, low)
  const away = distanceTo(own, 0.5)
  const [left, right] = [Math.min(joints.upperarm_l[0], joints.upperarm_r[0]), Math.max(joints.upperarm_l[0], joints.upperarm_r[0])].map((x) => camera.cx + (camera.focal * x) / far)
  const alike = plane(size, size)
  const free = plane(size, size)
  for (let y = Math.max(0, top - Math.ceil(AROUND[1] * metre)); y <= Math.min(size - 1, low + Math.ceil(AROUND[1] * metre)); y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      if (away.data[i] < 0.7 || away.data[i] > 0.4 * metre) continue
      free.data[i] = 1
      alike.data[i] = like(i)
    }
  const found = plane(size, size)
  for (let y = top; y <= low; y++)
    for (let x = Math.max(0, Math.floor(left - 0.06 * metre)); x < Math.min(size, right + 0.06 * metre); x++) {
      const i = y * size + x
      if (free.data[i] && away.data[i] < BESIDE * metre && alike.data[i] > 0.35) found.data[i] = alike.data[i]
    }
  const { labels, list } = components(found, 0.35)
  const good = new Set<number>()
  // hair falls: every patch continues hair that was last seen above it, first of all the hair that the networks found
  const ends: { x0: number; x1: number; y: number }[] = []
  const above = new Map<number, number>()
  for (let y = Math.max(0, Math.floor(shoulders - 0.1 * metre)); y <= low; y++) for (let x = 0; x < size; x++) if (classes.hair.data[y * size + x] * matte.data[y * size + x] > 0.6) above.set(Math.floor(x / 8), y)
  for (const [k, y] of above) ends.push({ x0: k * 8, x1: k * 8 + 8, y })
  const follows = (c: { minX: number; maxX: number; minY: number }) =>
    ends.some(({ x0, x1, y }) => {
      const gap = Math.max(0, c.minY - y)
      return gap < GAP * metre && Math.max(x0 - c.maxX, c.minX - x1) < 0.03 * metre + gap * 0.5
    })
  for (const c of list.sort((a, b) => a.minY - b.minY)) {
    if (!follows(c)) continue
    if (c.area < PATCH * metre ** 2 || (c.maxY - c.minY) / metre < 0.015) continue
    let [touch, similar, seen] = [Infinity, 0, 0]
    for (let y = c.minY; y <= c.maxY; y++) for (let x = c.minX; x <= c.maxX; x++) if (labels[y * size + x] === c.id) touch = Math.min(touch, away.data[y * size + x])
    if (touch > 0.008 * metre) continue
    // a dark lock in front of dark trees could as well be a tree
    const [near, wide] = AROUND.map((v) => v * metre)
    for (let y = Math.max(0, c.minY); y <= Math.min(size - 1, c.maxY); y++)
      for (let x = Math.max(0, Math.floor(c.minX - wide)); x <= Math.min(size - 1, c.maxX + wide); x++) {
        const i = y * size + x
        const side = Math.max(c.minX - x, x - c.maxX)
        if (!free.data[i] || side < near - BESIDE * metre || labels[i] === c.id) continue
        similar += alike.data[i]
        seen++
      }
    if (seen < 20 || similar / seen > 0.3) continue
    good.add(c.id)
    ends.push({ x0: c.minX, x1: c.maxX, y: c.maxY })
  }
  if (!good.size) return surface

  const hair = plane(size, size)
  hair.data.set(classes.hair.data)
  const outline = plane(size, size)
  outline.data.set(matte.data)
  const back = { ...depth, data: depth.data.slice() }
  const others = (['background', 'clothes', 'bodySkin', 'faceSkin', 'other'] as const).map((name) => [name, { ...classes[name], data: classes[name].data.slice() }] as const)
  for (let i = 0; i < n; i++) {
    if (!good.has(labels[i]) || classes.hair.data[i] * matte.data[i] > 0.4) continue
    hair.data[i] = 1
    for (const [, p] of others) p.data[i] = 0
    outline.data[i] = Math.max(outline.data[i], clamp(alike.data[i] * 1.4, 0, 1))
    // it hangs on the back, behind everything that the photo shows there
    back.data[i] = far + 0.11
  }
  return { ...surface, depth: back, view: { ...view, matte: outline, classes: { ...classes, ...Object.fromEntries(others), hair } } }
}
