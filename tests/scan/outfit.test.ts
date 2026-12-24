import { describe, expect, it } from 'vitest'
import type { GarmentSlot, ScanGarment, ScanNote } from '@/avatar/types'
import { wear } from '@/avatar/spec'
import { firstOutfit } from '@/scan/outfit'
import { RECIPE } from '@/wardrobe/recipes'

const piece = (slot: GarmentSlot, layer: number) => ({ id: `photo:${slot}`, slot, layer }) as ScanGarment
const outfit = (garments: ScanGarment[], notes: ScanNote[]) => firstOutfit({ garments, notes }).map((item) => item.garment)

describe('the first outfit', () => {
  it('is what the photo shows, from the inside to the outside', () => {
    expect(outfit([piece('outer', 45), piece('bottom', 18), piece('top', 20)], [])).toEqual(['photo:bottom', 'photo:top', 'photo:outer'])
    // somebody in a long shirt or at the beach shows their legs
    expect(outfit([piece('top', 20)], ['hands-hidden'])).toEqual(['photo:top'])
  })

  it('has trousers and shoes for legs that the photo does not show', () => {
    const plain = outfit([piece('top', 20)], ['legs-hidden'])
    expect(plain).toHaveLength(3)
    expect(plain.at(-1)).toBe('photo:top')
    for (const [id, slot] of [[plain[0], 'shoes'], [plain[1], 'bottom']]) expect(RECIPE.get(id)?.slot).toBe(slot)
    expect(outfit([piece('dress', 18)], ['legs-hidden'])).toHaveLength(2)
    expect(outfit([piece('bottom', 18), piece('shoes', 10)], ['feet-hidden'])).toEqual(['photo:shoes', 'photo:bottom'])
    expect(outfit([piece('bottom', 18)], ['feet-hidden'])).toHaveLength(2)
  })

  it('takes a hat that could not be copied from the wardrobe', () => {
    const hat = wear('beanie', { colors: { main: '#101820' } })
    expect(firstOutfit({ garments: [piece('top', 20)], notes: [], spare: [hat] }).at(-1)).toEqual(hat)
  })
})
