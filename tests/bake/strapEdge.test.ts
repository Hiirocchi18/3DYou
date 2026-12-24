import { describe, expect, it } from 'vitest'
import type { Back } from '@/bake/back'
import { strapEdges } from '@/bake/strapEdge'

const [W, H] = [160, 200]
const CELL = 0.004

/** A chest whose straps run straight down, with edges that jump by one cell from row to row. */
function chest() {
  const label = new Int8Array(W * H).fill(-1)
  const aside = Float32Array.from({ length: W * H }, (_, i) => Math.abs((i % W) + 0.5 - W / 2) * CELL)
  for (let i = 0; i < W * H; i++) {
    const r = Math.floor(i / W)
    const jitter = (r % 2) * CELL
    if (Math.abs((i % W) + 0.5 - W / 2) < W / 4 && r > 4 && (r > 60 || Math.abs(aside[i] - 0.08) < 0.018 + jitter)) label[i] = 0
  }
  return { look: { roll: { columns: W, rows: H, triangle: new Int32Array(W * H) }, known: new Uint8Array(W * H).fill(1) } as never as Parameters<typeof strapEdges>[0], label, aside }
}

describe('edges of straps', () => {
  it('lie at one distance from the line of the strap, however its cells jump', () => {
    const { look, label, aside } = chest()
    const back: Pick<Back, 'label' | 'edge'> = { label }
    strapEdges(look, back, aside, [true, true])
    const crossing = (r: number) => {
      for (let c = W / 2; c < W * 0.75; c++) if (back.edge!.inside[r * W + c] >= 0.5) return c
      return -1
    }
    expect(crossing(8)).toBeGreaterThan(W / 2)
    expect(crossing(9)).toBe(crossing(8))
    expect(back.edge!.sure[8 * W + W / 2 + 20]).toBeGreaterThan(0.9)
    // where the photo shows the whole top its own edge counts
    expect(back.edge!.sure[90 * W + W / 2 + 20]).toBe(0)
  })

  it('leave shoulders with sleeves alone', () => {
    const { look, label, aside } = chest()
    const back: Pick<Back, 'label' | 'edge'> = { label }
    strapEdges(look, back, aside, [false, false])
    expect(back.edge).toBeUndefined()
  })
})
