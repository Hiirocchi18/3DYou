import { describe, expect, it } from 'vitest'
import { reachOfLight } from '@/render/reach'
import { shadeHandlers } from '@/render/shadeHandlers'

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

describe('light around an avatar', () => {
  const skin = sheet(0.4, 0)
  const above = sheet(1, 0.05)
  const both = [...skin.triangles, ...above.triangles.map((v) => v + 81)]
  const input = { points: Float32Array.from([...skin.points, ...above.points]), hair: null, light: even }

  it('is whole in the open and small under a cover', () => {
    for (const quick of [false, true]) {
      const open = reachOfLight({ ...input, triangles: skin.triangles, quick })
      const covered = reachOfLight({ ...input, triangles: both, quick })
      expect(Math.min(...open.subarray(0, 81))).toBeGreaterThan(0.95)
      expect(covered[40]).toBeLessThan(0.25)
      // the upper side of the cover lies in the open
      expect(covered[81 + 40]).toBeGreaterThan(0.95)
    }
  })

  it('is stopped by dense hair, but not by a few strands', () => {
    // points spread evenly over a layer above the sheet
    const count = 400000
    const points = Float32Array.from({ length: count * 3 }, (_, i) => {
      const n = Math.floor(i / 3)
      return i % 3 === 0 ? ((n * 0.7548777) % 1) - 0.5 : i % 3 === 1 ? 0.05 + 0.02 * ((n * 0.618034) % 1) : ((n * 0.5698403) % 1) - 0.5
    })
    // one layer of hair takes away two thirds of the light
    const share = (layers: number) => reachOfLight({ ...input, triangles: skin.triangles, hair: { points, area: layers / count } })[40]
    expect(share(0.05)).toBeGreaterThan(0.9)
    expect(share(1)).toBeLessThan(0.6)
    expect(share(4)).toBeLessThan(0.15)
  })

  it('falls from where it comes, also when the avatar turns', () => {
    // a wall in front of the sheet, and light from the front only
    const wall = { points: skin.points.map((_, i) => (i % 3 === 0 ? above.points[i] : i % 3 === 1 ? above.points[i + 1] / 2 + 0.25 : 0.25)), triangles: above.triangles.map((v) => v + 81) }
    const front = Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? 1 : i >= 6 && i < 9 ? 1.4 : 0))
    const scene = { points: Float32Array.from([...skin.points, ...wall.points]), triangles: [...skin.triangles, ...wall.triangles], hair: null, light: front }
    const [towards, away] = [0, Math.PI].map((turn) => reachOfLight({ ...scene, turn })[40])
    expect(towards).toBeLessThan(away - 0.15)
  })

  it('goes through clear lenses, but not through cloth', () => {
    const still = Float32Array.from({ length: 56 * 16 }, (_, i) => (i % 16 % 5 ? 0 : 1))
    const limbs = ({ points, triangles }: { points: number[]; triangles: number[] }) => {
      const count = points.length / 3
      return { positions: Float32Array.from(points), bones: new Uint8Array(count * 4), weights: Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : 1)), indices: Uint32Array.from(triangles) }
    }
    const under = (clear: boolean) => {
      shadeHandlers.wear({ avatar: 901, body: limbs(skin), parts: [{ ...limbs(above), clear }], strands: null })
      const answer = shadeHandlers.reach({ avatar: 901, rest: Float32Array.from(skin.points), matrices: still, light: even, turn: 0, quick: true })
      shadeHandlers.forget({ avatar: 901 })
      return answer
    }
    expect(under(false).skin[40]).toBeLessThan(0.25)
    const lens = under(true)
    expect(lens.skin[40]).toBeGreaterThan(0.95)
    expect(Math.min(...lens.parts[0])).toBe(1)
  })
})
