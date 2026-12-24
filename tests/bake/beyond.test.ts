import { describe, expect, it } from 'vitest'
import { rgba } from '@/core/image'
import { lightBeyond } from '@/bake/beyond'
import { hueByte, ofBytes, shareByte } from '@/bake/shadows'
import { edgesOf } from '@/fit/edges'

const SIZE = 200
const CELLS = 50
/** Metres that the patch is wide. */
const WIDE = 0.25

/** A flat patch of skin, four texels per cell, with the light `lightAt` where the photo shows it. */
function patch(seen: (x: number, y: number) => boolean, share: number, warm: number) {
  const n = CELLS + 1
  const points = new Float32Array(n * n * 3)
  const xy = new Float32Array(n * n * 2)
  const quads = new Uint32Array(CELLS * CELLS * 4)
  const tris: number[] = []
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      points.set([(x / CELLS) * WIDE, (y / CELLS) * WIDE, 0], (y * n + x) * 3)
      xy.set([(x / CELLS) * SIZE, (y / CELLS) * SIZE], (y * n + x) * 2)
    }
  for (let y = 0; y < CELLS; y++)
    for (let x = 0; x < CELLS; x++) {
      const a = y * n + x
      quads.set([a, a + 1, a + n + 1, a + n], (y * CELLS + x) * 4)
      tris.push(a, a + 1, a + n + 1, a, a + n + 1, a + n)
    }
  const [extra, relief] = [rgba(SIZE, SIZE), rgba(SIZE, SIZE)]
  const before = new Uint8Array(SIZE * SIZE * 3)
  const trust = new Uint8Array(SIZE * SIZE)
  for (let i = 0; i < SIZE * SIZE; i++) {
    before.set([shareByte(1), hueByte(0), hueByte(0)], i * 3)
    const here = seen(((i % SIZE) + 0.5) / SIZE, (Math.floor(i / SIZE) + 0.5) / SIZE)
    trust[i] = here ? 255 : 0
    extra.data.set([0, 0, shareByte(here ? share : 1), hueByte(here ? warm : 0)], i * 4)
    relief.data[i * 4 + 3] = hueByte(0)
  }
  lightBeyond({ xy, tris, corners: tris, net: edgesOf(quads, points, n * n), size: SIZE, texel: (WIDE / SIZE) ** 2 }, { extra, relief, before, trust })
  return (x: number, y: number) => {
    const o = (Math.floor(y * SIZE) * SIZE + Math.floor(x * SIZE)) * 4
    return { ...ofBytes(extra.data[o + 2], extra.data[o + 3], relief.data[o + 3]), known: extra.data[o + 1] / 255 }
  }
}

describe('the light behind the edge of what the photo shows', () => {
  it('goes on without a step, and ends', () => {
    const at = patch((x) => x < 0.4, 0.5, 0.2)
    const [seen, behind, far] = [at(0.38, 0.5), at(0.41, 0.5), at(0.98, 0.5)]
    expect(seen.share).toBeCloseTo(0.5, 1)
    expect(seen.known).toBe(1)
    expect(Math.abs(behind.share - seen.share)).toBeLessThan(0.06)
    expect(Math.abs(behind.warm - seen.warm)).toBeLessThan(0.05)
    expect(far.share).toBeGreaterThan(0.9)
    expect(far.known).toBeLessThan(0.1)
  })

  it('stays under something as wide as a bracelet or a mask', () => {
    const masked = patch((x, y) => Math.abs(x - 0.5) > 0.16 || Math.abs(y - 0.5) > 0.16, 0.5, 0.2)
    // four centimetres from every edge
    expect(masked(0.5, 0.5).share).toBeLessThan(0.75)
    expect(masked(0.5, 0.5).known).toBeGreaterThan(0.5)
    expect(masked(0.36, 0.5).share).toBeLessThan(0.58)
  })

  it('does not carry spots of sun into places that nobody saw', () => {
    const at = patch((x) => x < 0.4, 3, 0)
    expect(at(0.38, 0.5).share).toBeCloseTo(3, 0)
    expect(at(0.5, 0.5).share).toBeLessThan(1.45)
  })
})
