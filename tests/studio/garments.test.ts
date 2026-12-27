import { expect, it } from 'vitest'
import { wear } from '@/avatar/spec'
import type { Scan, ScanGarment } from '@/avatar/types'
import { BONE } from '@/body/skeleton'
import { WARDROBE } from '@/wardrobe'
import { EXAMPLES } from '@/studio/documents'
import { HAIR_STYLES } from '@/hair'
import { barefoot, garmentInfo, garmentLabel, lent, moveLayer, notesOf, putOn, takeOff } from '@/ui/studio/garments'

const ids = (outfit: { garment: string }[]) => outfit.map((i) => i.garment)
const start = [wear('crew-socks'), wear('classic-tee'), wear('straight-jeans'), wear('leather-sneakers')]

it('replaces the piece of the same kind and keeps the order from the skin outwards', () => {
  expect(ids(putOn(start, 'hoodie', null))).toEqual(['crew-socks', 'hoodie', 'straight-jeans', 'leather-sneakers'])
  expect(ids(putOn(start, 'field-jacket', null)).at(-1)).toBe('field-jacket')
})

it('takes off top and bottom for a dress, and the dress for either', () => {
  const dressed = putOn(start, 'sundress', null)
  expect(ids(dressed)).toEqual(['crew-socks', 'sundress', 'leather-sneakers'])
  expect(ids(putOn(dressed, 'straight-jeans', null))).not.toContain('sundress')
})

it('layers on request, and never wears one piece twice', () => {
  const two = putOn(start, 'hoodie', null, true)
  expect(ids(two)).toEqual(['crew-socks', 'classic-tee', 'hoodie', 'straight-jeans', 'leather-sneakers'])
  expect(ids(putOn(two, 'hoodie', null, true)).filter((id) => id === 'hoodie')).toHaveLength(1)
  expect(ids(moveLayer(two, 'hoodie', -1)).slice(1, 3)).toEqual(['hoodie', 'classic-tee'])
  expect(ids(moveLayer(two, 'crew-socks', -1))).toEqual(ids(two))
  expect(ids(takeOff(two, 'hoodie'))).toEqual(ids(start))
})

it('knows a place for everything in the wardrobe', () => {
  for (const { id } of WARDROBE) expect(ids(putOn([], id, null))).toEqual([id])
})

it('offers examples that can be worn', () => {
  for (const example of EXAMPLES) {
    const spec = example.spec()
    for (const { garment } of spec.outfit) expect(garmentInfo(garment), garment).toBeDefined()
    expect(HAIR_STYLES.map((s) => s.id)).toContain(spec.hair.style)
  }
})

it('tells when nothing is on the feet', () => {
  expect(barefoot(start, null)).toBe(false)
  expect(barefoot(takeOff(start, 'leather-sneakers'), null)).toBe(true)
})

it('names the pieces that did not come from the photo', () => {
  const scan = { garments: [{ id: 'photo:top', slot: 'top', label: 'Top' }] } as unknown as Scan
  expect(lent([wear('photo:top'), wear('straight-jeans')], scan)).toEqual([garmentInfo('straight-jeans')!.label])
  expect(lent([wear('photo:top')], scan)).toEqual([])
  expect(lent(start, null)).toEqual([])
})

/** A piece whose cloth stands so many metres away from the chest and the thighs. */
const piece = (slot: 'top' | 'dress', chest: number, thighs: number): ScanGarment => {
  const parts: [number, number][] = [[BONE.lowerarm_l, 0.01], [BONE.spine_03, chest], [BONE.thigh_r, thighs]]
  const points = parts.flatMap((part) => Array.from({ length: 600 }, () => part))
  return {
    id: `photo:${slot}`, slot, label: 'From the photo', offsets: Float32Array.from(points.flatMap(([, away]) => [0, 0, away])),
    bones: Uint16Array.from(points.flatMap(([bone]) => [0, bone, 0, 0])), weights: Float32Array.from(points.flatMap(() => [0.2, 0.8, 0, 0])),
  } as unknown as ScanGarment
}
const withPiece = (garment: ScanGarment) => ({ garments: [garment] }) as unknown as Scan

it('puts a jacket in the place of the coat of the photo, with something below it', () => {
  const coat = withPiece(piece('dress', 0.018, 0.08))
  expect(ids(putOn([wear('photo:dress'), wear('high-tops')], 'blazer', coat))).toEqual(['classic-tee', 'straight-jeans', 'high-tops', 'blazer'])
  const jacket = withPiece(piece('top', 0.02, 0.029))
  expect(ids(putOn([wear('photo:top'), wear('chinos')], 'blazer', jacket))).toEqual(['classic-tee', 'chinos', 'blazer'])
  expect(ids(putOn([wear('photo:top'), wear('chinos')], 'blazer', jacket, true))).toContain('photo:top')
  expect(ids(putOn(putOn([wear('photo:top'), wear('chinos')], 'blazer', jacket), 'photo:top', jacket))).toEqual(['photo:top', 'chinos'])
})

it('wears a jacket over the shirt or the dress of the photo', () => {
  expect(ids(putOn([wear('photo:top'), wear('chinos')], 'blazer', withPiece(piece('top', 0.009, 0.009))))).toEqual(['photo:top', 'chinos', 'blazer'])
  expect(ids(putOn([wear('photo:dress')], 'blazer', withPiece(piece('dress', 0.009, 0.06))))).toEqual(['photo:dress', 'blazer'])
})

it('takes off what was cut together with the coat, once the coat is gone', () => {
  const legs = (away: number) => {
    const points = [BONE.thigh_r, BONE.calf_r].flatMap((bone) => Array.from({ length: 600 }, () => bone))
    return { id: 'photo:bottom', slot: 'bottom', label: 'From the photo', offsets: Float32Array.from(points.flatMap(() => [0, 0, away])), bones: Uint16Array.from(points.flatMap((bone) => [0, bone, 0, 0])), weights: Float32Array.from(points.flatMap(() => [0.2, 0.8, 0, 0])) } as unknown as ScanGarment
  }
  const worn = [wear('photo:bottom'), wear('photo:top')]
  const scan = (away: number) => ({ garments: [piece('top', 0.013, 0.048), legs(away)] }) as unknown as Scan
  expect(ids(putOn(worn, 'hoodie', scan(0.042)))).toEqual(expect.arrayContaining(['straight-jeans', 'hoodie']))
  expect(ids(putOn(worn, 'hoodie', scan(0.042)))).not.toContain('photo:bottom')
  expect(ids(takeOff(worn, 'photo:top', scan(0.042)))).toEqual(['straight-jeans'])
  // whole trousers stay, and so does everything while the coat is worn
  expect(ids(putOn(worn, 'hoodie', scan(0.02)))).toContain('photo:bottom')
  expect(ids(putOn(worn, 'high-tops', scan(0.042)))).toContain('photo:bottom')
})

it('calls a coat a coat, though the photo gives it as a dress', () => {
  expect(garmentLabel('photo:dress', withPiece(piece('dress', 0.018, 0.08)))).toBe('Coat from the photo')
  expect(garmentLabel('photo:top', withPiece(piece('top', 0.02, 0.029)))).toBe('Jacket from the photo')
  expect(garmentLabel('photo:dress', withPiece(piece('dress', 0.009, 0.06)))).toBe('From the photo')
  expect(garmentLabel('classic-tee', null)).toBe(garmentInfo('classic-tee')!.label)
})

it('does not say that legs are hidden when their tights were taken from the photo', () => {
  const read = (...slots: string[]) => notesOf({ notes: ['legs-hidden', 'face-small'], garments: slots.map((slot) => ({ id: `photo:${slot}`, slot })) } as unknown as Scan)
  expect(read('dress', 'socks', 'shoes')).toEqual(['face-small'])
  expect(read('top', 'bottom', 'shoes')).toEqual(['face-small'])
  // a long dress hides the legs though the shoes look out below it, and trousers alone may end above the knees
  expect(read('dress', 'shoes')).toEqual(['legs-hidden', 'face-small'])
  expect(read('top', 'bottom')).toEqual(['legs-hidden', 'face-small'])
})
