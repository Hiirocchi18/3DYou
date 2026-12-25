import { describe, expect, it } from 'vitest'
import { followLocks } from '@/hair/photoView'

const SIZE = 96
const picture = (value: (x: number, y: number) => number) => ({ width: SIZE, height: SIZE, channels: 1, data: Float32Array.from({ length: SIZE * SIZE }, (_, i) => value(i % SIZE, Math.floor(i / SIZE))) })

describe('locks that fade in the photo', () => {
  it('are followed down to their end when they are narrow', () => {
    // solid hair, below it a lock of three pixels that lets the background through
    const all = picture((x, y) => (y < 30 ? 1 : x >= 40 && x < 43 && y < 60 ? 0.25 : 0))
    const mask = picture((_, y) => (y < 30 ? 1 : 0))
    followLocks(mask, all.data)
    expect(mask.data[55 * SIZE + 41]).toBeGreaterThan(0.5)
    expect(mask.data[62 * SIZE + 41]).toBe(0)
    expect(mask.data[55 * SIZE + 45]).toBe(0)
  })
  it('do not make a soft rim wider, and threads with no hair above stay out', () => {
    const all = picture((x, y) => (y < 30 ? 1 : y < 40 && x < 60 ? 0.3 : x === 80 && y > 50 ? 0.4 : 0))
    const mask = picture((_, y) => (y < 30 ? 1 : 0))
    followLocks(mask, all.data)
    expect(mask.data[35 * SIZE + 30]).toBe(0)
    expect(mask.data[70 * SIZE + 80]).toBe(0)
  })
})
