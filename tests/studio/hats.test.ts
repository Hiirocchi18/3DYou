import { expect, it } from 'vitest'
import { wear } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'
import { volumeUnder } from '@/studio/hats'

it('presses hair under a hat, but not under the one that it was read with', () => {
  const [shirt, beanie] = [wear('classic-tee'), wear('beanie')]
  const scan = { garments: [] } as unknown as Scan
  expect(volumeUnder([shirt], [shirt], null, 0.4)).toBe(0.4)
  expect(volumeUnder([shirt, beanie], [shirt], scan, 0.4)).toBeLessThan(-1)
  expect(volumeUnder([shirt, beanie], [shirt, beanie], null, 0)).toBeLessThan(-1)
  expect(volumeUnder([shirt, beanie], [shirt, beanie], scan, 0.4)).toBe(0.4)
})
