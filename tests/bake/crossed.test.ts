import { describe, expect, it } from 'vitest'
import { withoutSleeves } from '@/bake/crossed'

const [W, H] = [200, 200]
const BEIGE = [0.3, 0.2, 0.1]
const WHITE = [0.8, 0.8, 0.78]

const trunk = (colour: (c: number, r: number) => number[]) => ({
  roll: { columns: W, rows: H },
  known: Uint8Array.from({ length: W * H }, (_, i) => (Math.abs((i % W) - 100) < 60 ? 1 : 0)),
  firm: new Uint8Array(W * H).fill(1),
  label: new Int8Array(W * H),
  own: Float32Array.from({ length: W * H * 3 }, (_, o) => colour(((o / 3) | 0) % W, Math.floor(o / 3 / W))[o % 3]),
})
const jacket = (c: number, r: number, bar: boolean) => (Math.abs(c - 100) > 18 || (bar && r >= 120 && r < 150 && c > 90) ? BEIGE : WHITE)

describe('crossed arms', () => {
  it('leave nothing of a sleeve on the shirt', () => {
    const look = trunk((c, r) => jacket(c, r, true))
    expect(withoutSleeves(look as never, 0)).toBeGreaterThan(25 * 30)
    expect(look.known[135 * W + 105]).toBe(0)
    expect(look.known[135 * W + 85]).toBe(1)
    expect(look.known[60 * W + 105]).toBe(1)
    expect(look.known[135 * W + 130]).toBe(1)
  })

  it('are not made up in an open jacket or in a striped shirt', () => {
    expect(withoutSleeves(trunk((c, r) => jacket(c, r, false)) as never, 0)).toBe(0)
    expect(withoutSleeves(trunk((_, r) => (r % 40 < 15 ? BEIGE : WHITE)) as never, 0)).toBe(0)
  })

  it('are not the dark threads of a flecked shirt', () => {
    const between = [0.5, 0.42, 0.33]
    const shirt = (c: number, r: number) => (c > 90 && c < 118 && r >= 120 && r < 150 ? (r < 125 ? BEIGE : between) : null)
    expect(withoutSleeves(trunk((c, r) => shirt(c, r) ?? jacket(c, r, false)) as never, 0)).toBe(0)
  })
})
