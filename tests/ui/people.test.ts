import { describe, expect, it } from 'vitest'
import { everybodyOnce } from '@/ui/measure/people'

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })

describe('people to choose from', () => {
  it('are asked about once each', () => {
    expect(everybodyOnce([box(100, 200, 300, 180), box(104, 208, 290, 176)]).map((p) => p.index)).toEqual([0])
  })
  it('stay two when one stands partly in front of the other', () => {
    expect(everybodyOnce([box(0, 0, 200, 600), box(80, 20, 200, 560), box(500, 0, 150, 500)]).map((p) => p.index)).toEqual([0, 1, 2])
  })
})
