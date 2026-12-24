import { describe, expect, it } from 'vitest'
import { adopt } from '@/bake/look'

const [W, H] = [40, 20]

describe('cloth that no garment covers', () => {
  const box = (x0: number, x1: number, y0: number, y1: number) => Uint8Array.from({ length: W * H }, (_, i) => (i % W >= x0 && i % W < x1 && i >= y0 * W && i < y1 * W ? 1 : 0))

  it('goes to the garment beside it with the longest border', () => {
    const lost = box(10, 20, 5, 15)
    // a shirt above, and trousers all around the rest
    const label = Int8Array.from(lost, (yes, i) => (yes ? -1 : i < 5 * W ? 0 : 1))
    adopt(lost, label, W)
    expect([...label].every((l) => l >= 0)).toBe(true)
    expect(label[8 * W + 12]).toBe(1)
  })

  it('stays open where nothing lies beside it, and specks do not count', () => {
    const alone = new Int8Array(W * H).fill(-1)
    adopt(box(10, 20, 5, 15), alone, W)
    expect(alone.every((l) => l < 0)).toBe(true)
    const speck = box(10, 13, 5, 8)
    const label = Int8Array.from(speck, (yes) => (yes ? -1 : 0))
    adopt(speck, label, W)
    expect(label[6 * W + 11]).toBe(-1)
  })
})
