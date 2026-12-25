import { describe, expect, it } from 'vitest'
import { calmHem, calmLine, levelCuff } from '@/bake/hem'

const W = 200

describe('the hem of a shirt', () => {
  it('has no waves', () => {
    const line = calmLine(Float32Array.from({ length: W }, (_, c) => 100 + 4 * Math.sin((2 * Math.PI * c) / 12)))
    expect(Math.max(...line) - Math.min(...line)).toBeLessThan(2)
  })

  it('keeps the step of an open jacket', () => {
    const line = calmLine(Float32Array.from({ length: W }, (_, c) => (c < 100 ? 80 : 120)))
    expect(line[95]).toBeCloseTo(80)
    expect(line[104]).toBeCloseTo(120)
  })

  it('stays close to what the photo shows', () => {
    const H = 150
    const cells = W * H
    const at = (c: number) => (c > 90 && c < 96 ? 130 : 100)
    const label = Int8Array.from({ length: cells }, (_, i) => (Math.floor(i / W) < at(i % W) ? 0 : 1))
    const known = new Uint8Array(cells).fill(1)
    calmHem({ roll: { columns: W, rows: H, triangle: new Int32Array(cells) }, known, firm: known.slice() } as never, { label, tone: new Float32Array(cells * 3) }, (a, b) => a === 0 && b === 1)
    expect(label[(100 - 6) * W + 20]).toBe(0)
    expect(label[(100 + 1) * W + 20]).toBe(1)
  })
})

describe('the end of a trouser leg', () => {
  it('is level all around', () => {
    const [C, H] = [120, 100]
    const cells = C * H
    const at = (c: number) => (c > 30 && c < 40 ? 80 : 90)
    const label = Int8Array.from({ length: cells }, (_, i) => (Math.floor(i / C) < at(i % C) ? 1 : -1))
    const known = new Uint8Array(cells)
    levelCuff({ roll: { columns: C, rows: H, triangle: new Int32Array(cells) }, known, firm: known.slice() } as never, { label, tone: new Float32Array(cells * 3).fill(0.5) }, 1)
    expect(label[87 * C + 35]).toBe(1)
    expect(label[95 * C + 35]).toBe(-1)
    expect(label[87 * C + 100]).toBe(1)
  })
})
