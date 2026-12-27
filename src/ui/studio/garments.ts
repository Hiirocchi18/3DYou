import { wear, type OutfitItem } from '@/avatar/spec'
import type { GarmentSlot, Scan, ScanGarment, ScanNote } from '@/avatar/types'
import { isCoat, tornByCoat } from '@/studio/coat'
import { WARDROBE, type GarmentInfo } from '@/wardrobe'

const byId = new Map(WARDROBE.map((g) => [g.id, g]))
export const garmentInfo = (id: string): GarmentInfo | undefined => byId.get(id)
/** The photo gives a coat with everything below it as one piece, and that piece is called a dress or a top there. */
const fromPhoto = (garment: ScanGarment): string => (isCoat(garment) ? (garment.slot === 'dress' ? 'Coat from the photo' : 'Jacket from the photo') : garment.label)
export const garmentLabel = (id: string, scan: Scan | null): string => {
  const own = scan?.garments.find((g) => g.id === id)
  return byId.get(id)?.label ?? (own ? fromPhoto(own) : 'Garment')
}
export const garmentSlot = (id: string, scan: Scan | null): GarmentSlot => byId.get(id)?.slot ?? scan?.garments.find((g) => g.id === id)?.slot ?? 'top'

/** From the skin outwards. */
const RANK: Record<GarmentSlot, number> = { socks: 0, top: 1, bottom: 2, dress: 2, shoes: 3, outer: 4, glasses: 5, accessory: 5, hat: 6 }
/** What goes on below a jacket when the shirt and the skirt were part of the coat that came off. */
const PLAIN = { top: 'classic-tee', bottom: 'straight-jeans' }
/** What has to come off for a new piece. Tops can be layered on request. */
const REPLACES: Record<GarmentSlot, GarmentSlot[]> = {
  top: ['top', 'dress'], bottom: ['bottom', 'dress'], dress: ['dress', 'top', 'bottom'], outer: ['outer'], shoes: ['shoes'], socks: ['socks'], hat: ['hat'], glasses: ['glasses'], accessory: [],
}

/** Puts a piece on. With `layer` it goes over tops and dresses that are already worn. */
export function putOn(outfit: readonly OutfitItem[], garment: string, scan: Scan | null, layer = false): OutfitItem[] {
  return mend(outfit, place(outfit, garment, scan, layer), scan)
}

/** Without its coat, trousers that have the hem of the coat in them give way to whole ones. */
function mend(before: readonly OutfitItem[], after: OutfitItem[], scan: Scan | null): OutfitItem[] {
  const has = (outfit: readonly OutfitItem[], is: typeof isCoat) => scan?.garments.find((g) => is(g) && outfit.some((item) => item.garment === g.id))
  const torn = has(after, tornByCoat)
  return torn && has(before, isCoat) && !has(after, isCoat) ? place(after, PLAIN.bottom, scan) : after
}

function place(outfit: readonly OutfitItem[], garment: string, scan: Scan | null, layer = false): OutfitItem[] {
  const slot = garmentSlot(garment, scan)
  const off = layer && (slot === 'top' || slot === 'outer') ? [] : REPLACES[slot]
  const coats = scan && !layer ? scan.garments.filter(isCoat).map((g) => g.id) : []
  // the coat of the photo and a jacket of the wardrobe change places as well
  const under = (item: OutfitItem) => coats.includes(garment) && garmentInfo(item.garment)?.slot === 'outer'
  const kept = outfit.filter((item) => item.garment !== garment && !off.includes(garmentSlot(item.garment, scan)) && !under(item))
  const coat = slot === 'outer' ? kept.find((item) => coats.includes(item.garment)) : undefined
  if (coat) return changeCoat(kept.filter((item) => item !== coat), garment, garmentSlot(coat.garment, scan) === 'dress', scan)
  let at = kept.length
  while (at > 0 && RANK[garmentSlot(kept[at - 1].garment, scan)] > RANK[slot]) at--
  return [...kept.slice(0, at), wear(garment), ...kept.slice(at)]
}

/** A jacket in place of the coat of the photo, whose shirt goes with it. */
function changeCoat(outfit: OutfitItem[], garment: string, long: boolean, scan: Scan | null): OutfitItem[] {
  const worn = (slot: GarmentSlot) => outfit.some((item) => garmentSlot(item.garment, scan) === slot)
  const missing = (['top', 'bottom'] as const).filter((slot) => !worn('dress') && !worn(slot) && (slot === 'top' || long))
  return [...missing.map((slot) => PLAIN[slot]), garment].reduce((on, id) => place(on, id, scan), outfit)
}

export const takeOff = (outfit: readonly OutfitItem[], garment: string, scan: Scan | null = null): OutfitItem[] => mend(outfit, outfit.filter((item) => item.garment !== garment), scan)

/** Moves a piece one place outwards (+1) or inwards (-1). */
export function moveLayer(outfit: readonly OutfitItem[], garment: string, by: 1 | -1): OutfitItem[] {
  const at = outfit.findIndex((item) => item.garment === garment)
  const to = at + by
  if (at < 0 || to < 0 || to >= outfit.length) return [...outfit]
  const next = [...outfit]
  ;[next[at], next[to]] = [next[to], next[at]]
  return next
}

/** Whether an outfit leaves the feet bare. Nobody notices that by themselves until they look down. */
export const barefoot = (outfit: readonly OutfitItem[], scan: Scan | null): boolean => !outfit.some((item) => garmentSlot(item.garment, scan) === 'shoes')

/** Pieces of the wardrobe that dress what the photo does not show, or what could not be taken from it. */
export const lent = (outfit: readonly OutfitItem[], scan: Scan | null): string[] => outfit.flatMap(({ garment }) => (scan && !scan.garments.some((g) => g.id === garment) ? [garmentLabel(garment, scan)] : []))

/**
 * What the photo did not show well. The reading asks for the knees when it says that legs are hidden, and a skirt or a coat
 * covers knees: whoever has tights, socks, or trousers with shoes from the photo was seen down to the feet.
 */
export function notesOf(scan: Scan): ScanNote[] {
  const seen = (slot: GarmentSlot) => scan.garments.some((g) => g.slot === slot)
  const legs = seen('socks') || (seen('bottom') && seen('shoes'))
  return scan.notes.filter((note) => !(legs && note === 'legs-hidden'))
}
