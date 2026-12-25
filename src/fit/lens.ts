/**
 * Which lens a photo was taken through, when the file does not tell. A person far away with a long lens looks like a person close by with a
 * short one, but the ground gives it away: shoes are seen from the side when the camera is far, and from above when it is close.
 */
import { clamp } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'

/** Focal length against the longer side of the photo: between a phone held at a distance and a camera with a portrait lens. */
export const USUAL_LENS = 1.25
/** From how far away somebody else takes a photo, in metres. */
const USUAL_DISTANCE = 2.6

/** How much lenses and distances differ (logarithms), and how exactly shoes and the balance of the body tell the angle of the ground, in radians. */
const LENSES = 0.5
const DISTANCES = 0.65
const ANGLE = 0.075
const [SHORTEST, LONGEST] = [0.6, 4]

/**
 * The lens to expect for a person who is this large in the photo: pixels to a metre against its longer side. Hardly anybody steps up to
 * half a metre for a portrait of head and shoulders, they take a longer lens; and whoever is small in a wide view was taken with a short one.
 */
export function usualLens(size: number): number {
  const nearer = Math.log((USUAL_DISTANCE * size) / USUAL_LENS)
  return clamp(USUAL_LENS * Math.exp(nearer / (1 + (DISTANCES / LENSES) ** 2)), SHORTEST, LONGEST)
}

const pitch = (up: Vec3) => Math.atan2(up[2], up[1])

export interface Ground {
  /** The middle between both feet, in camera space. */
  feet: Vec3
  /** Upwards from the ground, as the shoes in the photo tell, and from the feet to the centre of mass, in camera space. */
  floor: Vec3
  person: Vec3
  /** Focal length of the fit, against the longer side of the photo: the one to expect. */
  lens: number
}

/**
 * The likely lens. People stand upright on their ground. If the shoes say that the ground leans away below an upright person, they are
 * seen from a lower angle than the lens makes believe, so it was a longer one.
 */
export function lensOf({ feet, floor, person, lens }: Ground): number {
  // how far below the middle of the photo the feet are, and the angle at which the camera sees the ground there
  const below = (lens * -feet[1]) / -feet[2]
  const seen = Math.atan(below / lens) + pitch(floor)
  let [best, least] = [lens, Infinity]
  for (let s = Math.log(SHORTEST); s <= Math.log(LONGEST); s += 0.01) {
    const other = Math.exp(s)
    const cost = ((Math.atan(below / other) + pitch(person) - seen) / ANGLE) ** 2 + (Math.log(other / lens) / LENSES) ** 2
    if (cost < least) [best, least] = [other, cost]
  }
  return clamp(best, SHORTEST, LONGEST)
}
