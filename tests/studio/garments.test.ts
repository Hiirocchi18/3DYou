import { expect, it } from 'vitest'
import { wear } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'
import { WARDROBE } from '@/wardrobe'
import { EXAMPLES } from '@/studio/documents'
import { HAIR_STYLES } from '@/hair'
import { barefoot, garmentInfo, lent, moveLayer, putOn, takeOff } from '@/ui/studio/garments'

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
