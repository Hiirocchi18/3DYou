/** Reflections in the eyes: from their place in the photo to the direction of the light, on the same cornea that is drawn. */
import type { Glint } from '@/avatar/types'
import { DOME, DOME_AT, IRIS, type Eye } from '@/body/eyes'
import { luminance } from '@/core/image'
import type { PhotoCamera } from '@/core/raster'
import { add, dot, mul, sub, unit, type Vec3 } from '@/core/vec'
import type { EyeParts } from './unmix'

/**
 * `sight` is where the eye looks, in the space of the camera, and so is the direction that comes back. The reflection is
 * looked for beside the iris of the avatar, which can lie a little off the one in the photo. `pixels` is the radius of the
 * iris in the photo.
 */
export function glintOf({ at, power }: NonNullable<EyeParts['glint']>, pixels: number, { centre, radius }: Eye, sight: Vec3, camera: PhotoCamera): Glint | null {
  const middle = add(centre, mul(sight, DOME_AT * radius))
  const curve = DOME * radius
  // the iris seen from the front, as wide as the pixels say
  const iris = add(centre, mul(sight, Math.sqrt(1 - IRIS * IRIS) * radius))
  const size = (IRIS * radius) / -iris[2]
  const ray = unit([iris[0] / -iris[2] + at[0] * size, iris[1] / -iris[2] - at[1] * size, -1])
  const along = dot(ray, middle)
  const inside = along * along - dot(middle, middle) + curve * curve
  if (inside <= 0 || camera.focal <= 0) return null
  const normal = unit(sub(mul(ray, along - Math.sqrt(inside)), middle))
  const towards = unit(sub(ray, mul(normal, 2 * dot(ray, normal))))
  const millimetres = ((1000 * IRIS * radius) / pixels) ** 2
  return { towards, power: mul(power, millimetres) }
}

/** The reflection that eyes have in a light, when the photo is too small to show it. `light` in the frame of the avatar. */
export function usualGlint(light: ArrayLike<number>, shade: Vec3): Glint {
  const strength = (i: number) => luminance(light[i * 3], light[i * 3 + 1], light[i * 3 + 2])
  // seldom does a light stand so far to the side that the eyes would not catch it
  const base = Math.max(1e-3, strength(0))
  const towards = unit([(1.4 * strength(3)) / base, 0.3 + Math.max(0, strength(1)) / base, 0.75 + Math.max(0, strength(2)) / base])
  return { towards, power: shade.map((v, c) => (0.45 * v * light[c]) / base) as Vec3 }
}
