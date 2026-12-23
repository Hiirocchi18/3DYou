/** The map of a garment that holds what the photo's light did to it. Shared by the bake and the shader. */
import type { SurfaceMaps } from '@/avatar/types'
import type { Rgba } from '@/core/image'

/** Maps of a photo garment. `light`: factor on the photo's light per channel, as square roots, 255 for `MOST_LIGHT`. */
export interface LitMaps extends SurfaceMaps {
  light?: Rgba | null
}

/** Largest factor that the map holds. */
export const MOST_LIGHT = 8

export const lightByte = (factor: number): number => Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, factor / MOST_LIGHT))))
