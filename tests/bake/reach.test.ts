import { describe, expect, it } from 'vitest'
import { reachOfLight } from '@/bake/reach'

/** A level square of 8 x 8 cells, seen from above. */
function sheet(size: number, y: number): { points: number[]; triangles: number[] } {
  const points: number[] = []
  const triangles: number[] = []
  for (let j = 0; j <= 8; j++) for (let i = 0; i <= 8; i++) points.push((i / 8 - 0.5) * size, y, (j / 8 - 0.5) * size)
  for (let j = 0; j < 8; j++)
    for (let i = 0; i < 8; i++) {
      const a = j * 9 + i
      triangles.push(a, a + 9, a + 1, a + 1, a + 9, a + 10)
    }
  return { points, triangles }
}

/** Light of the same strength from all sides. */
const even = Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? 3 : 0))

describe('light on hidden skin', () => {
  const skin = sheet(0.4, 0)
  const above = sheet(1, 0.05)
  const input = { points: Float32Array.from([...skin.points, ...above.points]), count: 81, skin: skin.triangles, hair: null, light: even }

  it('is whole in the open and small under a cover', () => {
    const open = reachOfLight({ ...input, triangles: skin.triangles })
    const covered = reachOfLight({ ...input, triangles: [...skin.triangles, ...above.triangles.map((v) => v + 81)] })
    expect(Math.min(...open)).toBeGreaterThan(0.95)
    expect(covered[40]).toBeLessThan(0.25)
  })

  it('is stopped by dense hair, but not by a few strands', () => {
    // points spread evenly over a layer above the sheet
    const strands = (count: number) => Float32Array.from({ length: count * 3 }, (_, i) => {
      const n = Math.floor(i / 3)
      return i % 3 === 0 ? ((n * 0.7548777) % 1) - 0.5 : i % 3 === 1 ? 0.05 + 0.02 * ((n * 0.618034) % 1) : ((n * 0.5698403) % 1) - 0.5
    })
    const few = reachOfLight({ ...input, triangles: skin.triangles, hair: strands(3000) })
    const many = reachOfLight({ ...input, triangles: skin.triangles, hair: strands(1200000) })
    expect(few[40]).toBeGreaterThan(0.85)
    expect(many[40]).toBeLessThan(0.45)
  })
})
