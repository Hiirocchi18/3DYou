import { expect, it } from 'vitest'
import type { MouthLook } from '@/photo/teeth'
import { inMouth } from '@/scan/colours'

const LAMP = [0.9, 0.9, 0.9]
const USUAL = { teeth: [0.4, 0.33, 0.26], flesh: [0.08, 0.03, 0.025] } as const
const usual = { teeth: [...USUAL.teeth], flesh: [...USUAL.flesh] } as { teeth: [number, number, number]; flesh: [number, number, number] }
const look = (part: Partial<MouthLook>): MouthLook => ({ upper: 0, lower: 0, teeth: null, dark: null, gap: 8, ...part })

it('compares the teeth of the photo with usual ones in the same light', () => {
  const { mouth, deep } = inMouth({ look: look({ upper: 0.5, teeth: [0.18, 0.1485, 0.117], dark: [0.036, 0.0135, 0.01125] }), usual }, LAMP)
  for (const v of mouth) expect(v).toBeCloseTo(0.5, 2)
  for (const v of deep!) expect(v).toBeCloseTo(0.5, 2)
})

it('keeps teeth dark that the photo does not show', () => {
  const { mouth } = inMouth({ look: look({ dark: [0.02, 0.01, 0.01] }), usual }, LAMP)
  expect(mouth[0]).toBeLessThan(0.1)
})

it('takes no hue from the noise of the dark, and nothing from a line of it', () => {
  const { deep } = inMouth({ look: look({ dark: [0.02, 0.02, 0.0005] }), usual }, LAMP)
  expect(Math.max(...deep!) / Math.min(...deep!)).toBeLessThan(2.2)
  expect(inMouth({ look: look({ upper: 0.5, lower: 0.4, teeth: [0.2, 0.2, 0.2], dark: [0.02, 0.02, 0.02] }), usual }, LAMP).deep).toBeUndefined()
})

it('expects usual teeth behind closed lips', () => {
  expect(Math.min(...inMouth(null, LAMP).mouth)).toBeGreaterThan(0.8)
})
