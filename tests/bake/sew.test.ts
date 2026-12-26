import { expect, it } from 'vitest'
import { jumps } from '@/bake/sew'

it('tells the edge of a white scarf on a black coat from folds in one cloth', () => {
  const tones = [0.7, 0.68, 0.66, 0.012, 0.012, 0.013, 0.02, 0.02, 0.022]
  expect(jumps(tones, 0, tones, 3)).toBe(true)
  expect(jumps(tones, 3, tones, 0)).toBe(true)
  expect(jumps(tones, 3, tones, 6)).toBe(false)
})
