/** Hair below a hat of the wardrobe. Hair knows nothing of hats, so full hair would come through the felt. */
import type { OutfitItem } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'
import { WARDROBE } from '@/wardrobe'

/** Volume of the hair below a hat: a little less than the flattest that the tape for volume offers. */
const PRESSED = -1.25
const HATS: ReadonlySet<string> = new Set(WARDROBE.filter((g) => g.slot === 'hat').map((g) => g.id))

/**
 * The volume that hair keeps under what is worn. A hat that stands in for the one in the photo changes nothing, because the
 * hair was read with a hat on it.
 */
export function volumeUnder(outfit: readonly OutfitItem[], home: readonly OutfitItem[], scan: Scan | null, volume: number): number {
  const pressed = outfit.some(({ garment }) => HATS.has(garment) && !(scan && home.some((item) => item.garment === garment)))
  return pressed ? Math.min(volume, PRESSED) : volume
}
