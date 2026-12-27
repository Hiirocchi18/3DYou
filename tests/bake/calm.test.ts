import { describe, expect, it } from 'vitest'
import { calmed } from '@/bake/seen'
import { plane } from '@/core/image'

describe('the relief of the skin', () => {
  it('fades out before a hand that hides the cheek', () => {
    const [known, hidden] = [plane(40, 40), plane(40, 40)]
    for (let i = 0; i < 1600; i++) (i % 40 < 25 ? known : hidden).data[i] = 16
    const { data } = calmed(known, hidden)
    const row = Array.from(data.subarray(400, 440))
    expect(row[10]).toBe(1)
    expect(row[24]).toBeLessThan(0.3)
    expect(row[30]).toBe(0)
    // in small steps, without an edge
    for (let c = 1; c < 40; c++) expect(Math.abs(row[c] - row[c - 1])).toBeLessThan(0.55)
  })

  it('stays between single texels that the photo misses, and where it shows everything', () => {
    const [known, hidden] = [plane(20, 20), plane(20, 20)]
    known.data.fill(14)
    hidden.data.fill(2)
    expect(calmed(known, hidden).data.every((v) => v === 1)).toBe(true)
    hidden.data.fill(0)
    expect(calmed(known, hidden).data.every((v) => v === 1)).toBe(true)
  })
})
