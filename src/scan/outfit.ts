/** What the avatar wears first: the clothes of the photo, and plain ones for the parts of the person that it does not show. */
import { wear, type OutfitItem } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'

/** From the wardrobe, for legs and feet that lie beyond the edge of the photo. */
const TROUSERS = 'straight-jeans'
const SHOES = 'low-tops'

export function firstOutfit({ garments, notes }: Pick<Scan, 'garments' | 'notes'>): OutfitItem[] {
  const worn = new Set(garments.map((g) => g.slot))
  const legless = notes.includes('legs-hidden')
  const plain: string[] = []
  if ((legless || notes.includes('feet-hidden')) && !worn.has('shoes')) plain.push(SHOES)
  if (legless && !worn.has('bottom') && !worn.has('dress')) plain.push(TROUSERS)
  return [...plain, ...[...garments].sort((a, b) => a.layer - b.layer).map((g) => g.id)].map((id) => wear(id))
}
