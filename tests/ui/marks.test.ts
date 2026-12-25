import { expect, it } from 'vitest'
import { inPhoto } from '@/ui/measure/Marks'

it('leaves out tapes along limbs that the photo does not show', () => {
  expect(inPhoto({ id: 'leg', points: Float32Array.of(0.4, 0.5, 0.4, 0.7, 0.4, 0.95) })).toBe(true)
  expect(inPhoto({ id: 'leg', points: Float32Array.of(0.4, 0.98, 0.4, 1.4, 0.4, 1.9) })).toBe(false)
  expect(inPhoto({ id: 'height', points: Float32Array.of(0.8, 0.1, 0.8, 2.4) })).toBe(true)
})
