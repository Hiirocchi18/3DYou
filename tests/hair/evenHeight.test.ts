import { describe, expect, it } from 'vitest'
import type { Vec3 } from '@/core/vec'
import { evenHeight } from '@/hair/evenHeight'
import { POINTS } from '@/hair/strands'

/** A round head of 10 cm. */
const field = { at: (x: number, y: number, z: number) => Math.hypot(x, y, z) - 0.1, away: (x: number, y: number, z: number, out: Vec3) => { const l = Math.hypot(x, y, z); [out[0], out[1], out[2]] = [x / l, y / l, z / l] } }
const head = { place: (x: number, y: number, z: number, out: Vec3) => { [out[0], out[1], out[2]] = [x / 0.1, y / 0.1, z / 0.1]; return Math.hypot(...out) }, liftAt: () => 0.03 }

describe('height of hair', () => {
  it('is the same beside a crest that the photo has raised', () => {
    const count = 9000
    const positions = new Float32Array(count * POINTS * 3)
    const crest: boolean[] = []
    for (let s = 0; s < count; s++) {
      const y = (s + 0.5) / count
      const r = Math.sqrt(1 - y * y)
      const way = [Math.cos(s * 2.39996) * r, y, Math.sin(s * 2.39996) * r]
      crest.push(Math.abs(way[2]) < 0.12)
      for (let i = 0; i < POINTS; i++) for (let c = 0; c < 3; c++) positions[(s * POINTS + i) * 3 + c] = way[c] * (0.1 + ((crest[s] ? 0.03 : 0.019) * i) / (POINTS - 1))
    }
    evenHeight(positions, head, field as unknown as Parameters<typeof evenHeight>[2])
    const mean = (of: boolean) => {
      const list = crest.flatMap((v, s) => (v === of ? [field.at(...(positions.slice((s * POINTS + POINTS - 1) * 3, (s + 1) * POINTS * 3) as unknown as Vec3))] : []))
      return list.reduce((a, b) => a + b, 0) / list.length
    }
    expect(mean(true) / mean(false)).toBeLessThan(1.18)
    expect(mean(false)).toBeGreaterThan(0.025)
  })
  it('changes on top of long hair only', () => {
    const count = 6000
    const positions = new Float32Array(count * POINTS * 3)
    // every strand lies on the head and then hangs beside it
    for (let s = 0; s < count; s++) {
      const turn = s * 2.39996
      for (let i = 0; i < POINTS; i++) {
        const down = Math.max(0, (i / (POINTS - 1)) * 0.35 - 0.12)
        const rise = Math.PI / 2 - Math.min(1, (i / (POINTS - 1)) * 0.35 / 0.12) * (Math.PI / 2)
        positions.set([Math.cos(turn) * Math.cos(rise) * 0.118, Math.sin(rise) * 0.118 - down, Math.sin(turn) * Math.cos(rise) * 0.118], (s * POINTS + i) * 3)
      }
    }
    const before = positions.slice()
    evenHeight(positions, head, field as unknown as Parameters<typeof evenHeight>[2], true)
    const at = (list: Float32Array, i: number) => field.at(...(list.slice(i * 3, i * 3 + 3) as unknown as Vec3))
    expect(at(positions, 2)).toBeGreaterThan(at(before, 2) + 0.006)
    expect(positions.slice((POINTS - 6) * 3, POINTS * 3)).toEqual(before.slice((POINTS - 6) * 3, POINTS * 3))
  })
})
