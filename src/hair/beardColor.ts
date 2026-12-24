/**
 * Colours for a beard: what the photo shows at each hair, without the light that fell there. A beard often has another
 * colour than the hair of the head, so nothing is taken from there. Hairs that the photo does not show get the colours of
 * others at the same height.
 */
import type { Strands } from '@/avatar/types'
import { BONE } from '@/body/skeleton'
import { byteToLinear, percentile } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { BodyField } from './field'
import type { Scene } from './fromPhoto'
import { hairShade, lightTable } from './openness'
import { lightAt } from './photoColor'
import type { Random } from './scalp'

const brightness = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

/**
 * `full` is 1 when no skin shows between the hairs; below that the camera has mixed both and the hairs are the darker part.
 * `sure` tells how certainly the photo shows a beard where a strand grows.
 */
export function paintBeard({ input }: Scene, beard: Strands, rest: BodyField, full: number, sure: (strand: number) => number, rand: Random): void {
  const { count, points, positions, colors } = beard
  const { view, camera, depth } = input.head
  const { size, image } = view
  const { before, behind } = lightTable(positions, count, beard.radii, rest, count * points)
  const m = input.matrices
  const h = BONE.head * 16
  const turn = (x: number, y: number, z: number, w: number): Vec3 => [0, 1, 2].map((r) => m[h + r] * x + m[h + 4 + r] * y + m[h + 8 + r] * z + m[h + 12 + r] * w) as Vec3
  const own = new Float32Array(count * 3)
  const known = new Float32Array(count)
  const list: { s: number; l: number }[] = []
  for (let s = 0; s < count; s++) {
    const i = s * points + (points >> 1)
    const p = turn(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2], 1)
    const o = i * 4
    const open = turn(before[o] - behind[o], before[o + 1] - behind[o + 1], before[o + 2] - behind[o + 2] + 5, 0)
    const wide = Math.hypot(open[0], open[1], open[2]) || 1
    const facing = -(open[0] * p[0] + open[1] * p[1] + open[2] * p[2]) / wide / Math.hypot(p[0], p[1], p[2])
    const [u, v] = [Math.floor(camera.cx - (camera.focal * p[0]) / p[2]), Math.floor(camera.cy + (camera.focal * p[1]) / p[2])]
    if (u < 3 || v < 3 || u >= size - 3 || v >= size - 3) continue
    const at = depth.data[v * size + u]
    const weight = smoothstep(0.05, 0.3, facing) * smoothstep(0.35, 0.7, sure(s)) * (at > 0 && at > -p[2] - 0.02 ? 1 : 0)
    if (weight < 0.05) continue
    const spots: number[][] = []
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) spots.push([0, 1, 2].map((c) => byteToLinear(image.data[((v + dy) * size + u + dx) * 4 + c])))
    spots.sort((a, b) => brightness(a) - brightness(b))
    const some = spots.slice(0, Math.round(lerp(3, 9, full)))
    // several strands lie over each other in one pixel, so the usual shade of the strand counts, not that of one point
    let shade = 0
    for (let k = 4; k < points; k += 4) shade += hairShade(before[(s * points + k) * 4 + 3] / 255) / 5
    const light = input.light ? lightAt(input.light, open[0] / wide, open[1] / wide, open[2] / wide) : [1, 1, 1]
    for (let c = 0; c < 3; c++) own[s * 3 + c] = clamp(some.reduce((a, b) => a + b[c], 0) / some.length / clamp(light[c] * Math.max(0.5, shade), 0.15, 4), 0.002, 0.8)
    known[s] = weight
    if (weight > 0.5) list.push({ s, l: brightness(own.subarray(s * 3, s * 3 + 3)) })
  }
  if (!list.length) return
  const middle = percentile(list.map((e) => e.l), 0.5)
  const hue = [0, 1, 2].map((c) => percentile(list.map((e) => own[e.s * 3 + c] / e.l), 0.5))
  // the lightest are glints or skin, the darkest are gaps
  const [low, high] = [middle * 0.55, middle * 1.9]
  const tidy = (s: number) => {
    const l = brightness(own.subarray(s * 3, s * 3 + 3))
    const goal = clamp(l, low, high)
    for (let c = 0; c < 3; c++) own[s * 3 + c] = goal * lerp(hue[c], own[s * 3 + c] / l, 0.6)
  }
  for (const { s } of list) tidy(s)
  const heights = list.map(({ s }) => ({ s, y: positions[s * points * 3 + 1] })).sort((a, b) => a.y - b.y)
  for (let s = 0; s < count; s++) {
    if (known[s] > 0 && known[s] <= 0.5) tidy(s)
    // somebody else at about the same height
    const y = positions[s * points * 3 + 1]
    let [a, b] = [0, heights.length - 1]
    while (a < b) {
      const mid = (a + b) >> 1
      if (heights[mid].y < y) a = mid + 1
      else b = mid
    }
    const other = heights[clamp(a + Math.round((rand() - 0.5) * heights.length * 0.12), 0, heights.length - 1)].s
    const k = Math.min(1, known[s] * 1.4)
    const tone = 0.82 + 0.36 * rand()
    for (let i = 0; i < points; i++)
      for (let c = 0; c < 3; c++) colors[(s * points + i) * 3 + c] = Math.floor(255 * clamp((own[s * 3 + c] * k + own[other * 3 + c] * (1 - k)) * tone * (0.86 + (0.28 * i) / points), 0.002, 0.95) + rand())
  }
}
