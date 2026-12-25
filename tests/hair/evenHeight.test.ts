import { describe, expect, it } from 'vitest'
import type { Vec3 } from '@/core/vec'
import { evenHeight } from '@/hair/evenHeight'
import { POINTS } from '@/hair/strands'

/** A round head of 10 cm. */
const field = { at: (x: number, y: number, z: number) => Math.hypot(x, y, z) - 0.1, away: (x: number, y: number, z: number, out: Vec3) => { const l = Math.hypot(x, y, z); [out[0], out[1], out[2]] = [x / l, y / l, z / l] } }
const head = { place: (x: number, y: number, z: number, out: Vec3) => { [out[0], out[1], out[2]] = [x / 0.1, y / 0.1, z / 0.1]; return Math.hypot(...out) }, liftAt: () => 0.03 }

describe('height of short hair', () => {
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
})
