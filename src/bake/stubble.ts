/**
 * Stubble is too short to be grown as hair, so it stays in the skin. But soft darkness counts as shade, and shade goes into
 * the light of the photo, which leaves only blotches of the stubble in any other light. Neither how dark it is nor its hue
 * tells it from the shade of a nose and a chin. Its texture does: wherever a beard grows, on both halves of the face, the skin
 * is rougher than on the cheeks. A bare face also has rough places, such as the corners of the mouth, but never all of them.
 */
import type { BodyModel } from '@/body/BodyModel'
import { percentile } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { Face } from '@/hair/face'
import { headNormals, Scalp } from '@/hair/scalp'
import type { Cover } from '@/photo/covers'
import { least, shade } from './light'
import type { Shot } from './shot'

export type Place = 'lip' | 'chin' | 'jaw' | 'cheek'

/** What the photo shows at one place of the face: brightness without the light, and how much it differs from what lies beside it, both as logs. */
export interface Bristle {
  place: Place
  half: 0 | 1
  level: number
  rough: number
}

/** Metres between neighbouring bristles, and the least of them that the photo has to show at each place. */
const APART = 0.0008
const FEWEST = 24
/** How much rougher than the cheeks the smoothest place has to be, how rough at least, and how much darker all of them are. */
const ROUGHER = [1.3, 1.75]
const ROUGH = [0.012, 0.02]
const DARKER = [0.1, 0.22]

/** How far a face has stubble, 0 to 1. */
export function stubbleOf(seen: readonly Bristle[]): number {
  const of = (place: Place, half: number) => seen.filter((s) => s.place === place && s.half === half)
  const middle = (list: readonly Bristle[]) => percentile(list.map((s) => s.level), 0.5)
  const texture = (list: readonly Bristle[]) => Math.sqrt(percentile(list.map((s) => s.rough ** 2), 0.6))
  const all = seen.filter((s) => s.place === 'cheek')
  if (all.length < FEWEST) return 0
  let [least, darker, places] = [Infinity, 0, 0]
  let halves = 0
  for (const half of [0, 1]) {
    const beside = of('cheek', half)
    const cheek = beside.length < FEWEST ? all : beside
    const here = (['lip', 'chin', 'jaw'] as const).map((place) => of(place, half)).filter((list) => list.length >= FEWEST)
    // the far half of a turned face says little
    if (here.length < 3) continue
    halves++
    for (const list of here) {
      const rough = texture(list)
      least = Math.min(least, smoothstep(ROUGHER[0], ROUGHER[1], rough / Math.max(1e-4, texture(cheek))) * smoothstep(ROUGH[0], ROUGH[1], rough))
      darker += middle(cheek) - middle(list)
      places++
    }
  }
  return halves ? least * smoothstep(DARKER[0], DARKER[1], darker / places) : 0
}

export interface Bristly {
  model: BodyModel
  /** Skin vertices in the space of the photo's camera. */
  points: Float32Array
  shot: Shot
  light: Float32Array
  covered: Cover | null
}

/** Reads the lower half of the face and the cheeks from the photo. */
export function bristles({ model, points, shot, light, covered }: Bristly): Bristle[] {
  const scalp = new Scalp(model)
  const face = new Face(scalp)
  const marks = model.faceLandmarks(scalp.average)
  const [nose, chin, eye, ear] = [2, 152, 159, 454].map((id) => marks.subarray(id * 3, id * 3 + 3))
  const { triangles, average } = scalp
  const normals = headNormals(points, triangles)
  const weakest = least(light)
  const out: Bristle[] = []
  const at = new Float64Array(3)
  const [lit, rgb] = [[0, 0, 0], [0, 0, 0]]
  const bright = (x: number, y: number) => {
    shot.color(x, y, rgb)
    return Math.log(Math.max(0, 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) + 0.004)
  }
  const mean = (of: ArrayLike<number>, t: number, w: readonly number[]): Vec3 => [0, 1, 2].map((c) => w[0] * of[triangles[t] * 3 + c] + w[1] * of[triangles[t + 1] * 3 + c] + w[2] * of[triangles[t + 2] * 3 + c]) as Vec3
  for (let t = 0; t < triangles.length; t += 3)
    for (const w of SPREAD) {
      const p = mean(average, t, w)
      if (p[2] < ear[2] + 0.012 || p[1] < chin[1] + 0.003) continue
      const x = Math.abs(p[0])
      const { moustache, chin: front, cheeks } = face.beard(p)
      const place: Place | null = moustache > 0.7 ? 'lip' : front > 0.7 ? 'chin' : cheeks > 0.75 ? 'jaw' : p[1] > nose[1] + 0.002 && p[1] < eye[1] - 0.014 && p[2] > ear[2] + 0.03 && x > 0.018 ? 'cheek' : null
      if (!place) continue
      const [q, n] = [mean(points, t, w), mean(normals, t, w)]
      const size = Math.hypot(n[0], n[1], n[2]) || 1
      if (-(n[0] * q[0] + n[1] * q[1] + n[2] * q[2]) / size / Math.hypot(q[0], q[1], q[2]) < 0.4) continue
      shot.place(q[0], q[1], q[2], at)
      const [u, v] = at
      if (shot.visible(u, v, -1 / q[2]) < 0.7 || shot.pureSkin(u, v) < 0.5 || (covered && covered(u, v) > 0.1)) continue
      shade(light, n[0] / size, n[1] / size, n[2] / size, lit)
      const here = bright(u, v)
      const d = Math.max(1, (APART * shot.camera.focal) / -q[2])
      // a slope, as at the edge of a shadow, is no texture
      const across = here - (bright(u + d, v) + bright(u - d, v)) / 2
      const along = here - (bright(u, v + d) + bright(u, v - d)) / 2
      const lamp = Math.max(weakest, 0.2126 * lit[0] + 0.7152 * lit[1] + 0.0722 * lit[2])
      out.push({ place, half: p[0] > 0 ? 0 : 1, level: here - Math.log(lamp), rough: clamp(Math.hypot(across, along), 0, 0.5) })
    }
  return out
}

/** Four places in each triangle. */
const SPREAD = [[1 / 3, 1 / 3, 1 / 3], [0.7, 0.15, 0.15], [0.15, 0.7, 0.15], [0.15, 0.15, 0.7]] as const
