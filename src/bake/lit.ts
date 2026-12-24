/**
 * How `SurfaceMaps.light` holds what the photo's light did to clothes: a factor per channel as a square root, 255 for
 * `MOST_LIGHT`. Shared by the bake and the shader.
 */

/** Largest factor that the map holds. */
export const MOST_LIGHT = 8

/** `SurfaceMaps.seen` holds colours up to this one, as sRGB. */
export const MOST_SEEN = 2

export const lightByte = (factor: number): number => Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, factor / MOST_LIGHT))))

/** Alpha of the holes in torn cloth: too little to be drawn, but the mesh goes on there for the threads that cross it. */
export const TORN = 64
