import { describe, expect, it } from 'vitest'
import { stubbleOf, type Bristle, type Place } from '@/bake/stubble'

/** Forty places on each part of both halves: how rough each part is and how much darker than the cheeks. */
function face(rough: Partial<Record<Place, number>>, dark: number, far: Partial<Record<Place, number>> = rough, seen: readonly number[] = [0, 1]): Bristle[] {
  return seen.flatMap((half) =>
    (['lip', 'chin', 'jaw', 'cheek'] as const).flatMap((place) =>
      Array.from({ length: 40 }, (_, i) => ({
        place,
        half: half as 0 | 1,
        level: (place === 'cheek' ? 0 : -dark) + 0.02 * Math.sin(i),
        rough: ((half ? far : rough)[place] ?? 0.03) * (0.7 + 0.015 * i),
      })),
    ),
  )
}

describe('stubble', () => {
  it('roughens all places where a beard grows, on both halves', () => {
    expect(stubbleOf(face({ lip: 0.09, chin: 0.09, jaw: 0.08 }, 0.35))).toBeGreaterThan(0.9)
    expect(stubbleOf(face({}, 0.35))).toBe(0)
  })
  it('is not made up where only the corners of the mouth are rough', () => {
    expect(stubbleOf(face({ lip: 0.09, chin: 0.08 }, 0.35))).toBe(0)
    expect(stubbleOf(face({ lip: 0.09, chin: 0.09, jaw: 0.08 }, 0.35, { lip: 0.08, chin: 0.04, jaw: 0.03 }))).toBe(0)
  })
  it('darkens the skin', () => {
    expect(stubbleOf(face({ lip: 0.09, chin: 0.09, jaw: 0.08 }, 0.02))).toBe(0)
  })
  it('is found on the half that a turned face shows', () => {
    expect(stubbleOf(face({ lip: 0.09, chin: 0.09, jaw: 0.08 }, 0.35, undefined, [1]))).toBeGreaterThan(0.9)
    expect(stubbleOf([])).toBe(0)
  })
})
