import { describe, expect, it } from 'vitest'
import { foreignOf, pieceNear } from '@/bake/back'
import { crispPieces } from '@/bake/pieces'
import type { Look } from '@/bake/look'

const [W, H] = [120, 20]

/** A black coat with a white scarf between the columns 30 and 50. The photo shows it up to column 50, and the tone fades from there. */
function coat(piece: number[]) {
  const n = W * H
  const known = Uint8Array.from({ length: n }, (_, i) => (i % W >= 10 && i % W < 50 ? 1 : 0))
  const usual = [0.01, 0.012, 0.012]
  const tone = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const c = i % W
    const share = c >= 30 && c < 50 ? 1 : c >= 50 && c < 90 ? Math.exp(-(c - 49) / 10) : 0
    for (let k = 0; k < 3; k++) tone[i * 3 + k] = usual[k] + (piece[k] - usual[k]) * share
  }
  const roll = { columns: W, rows: H, triangle: new Int32Array(n) } as unknown as Look['roll']
  return { look: { roll, known, mixed: new Uint8Array(n) }, back: { label: new Int8Array(n), tone }, usual }
}

describe('a scarf on a coat', () => {
  it('ends where it ends, without a grey stain beside it', () => {
    const { look, back, usual } = coat([0.7, 0.68, 0.66])
    expect(crispPieces(look, back, [usual])).toBeGreaterThan(300)
    const row = Array.from({ length: W }, (_, c) => back.tone[(10 * W + c) * 3])
    expect(row.filter((v) => v > 0.05 && v < 0.4).length).toBe(0)
    expect(row[40]).toBeCloseTo(0.7)
    expect(row[70]).toBeCloseTo(0.01)
  })
  it('is told from a lit place of the coat itself, which may fade', () => {
    const { look, back, usual } = coat([0.03, 0.034, 0.034])
    expect(crispPieces(look, back, [usual])).toBe(0)
  })
})

it('finds the scarf next to its mixed edge, and nothing beside the plain coat', () => {
  const { look, back, usual } = coat([0.7, 0.68, 0.66])
  const known = new Uint8Array(W * H).fill(1)
  const all = { known, label: back.label, tone: back.tone }
  expect(look.known.length).toBe(W * H)
  const foreign = foreignOf(all, [usual])
  // half way down the fading edge
  expect(back.tone[pieceNear(10 * W + 66, back.label, foreign, W) * 3]).toBeCloseTo(0.7)
  expect(pieceNear(10 * W + 12, back.label, foreign.map((v, i) => (i % W > 60 ? v : 0)), W)).toBe(-1)
})

it('takes no sample of either cloth from the blurred edge between them', () => {
  const { look, back, usual } = coat([0.7, 0.68, 0.66])
  look.known.fill(1)
  crispPieces(look, back, [usual])
  expect([15, 40, 55, 110].map((c) => look.mixed[10 * W + c])).toEqual([0, 0, 1, 0])
})
