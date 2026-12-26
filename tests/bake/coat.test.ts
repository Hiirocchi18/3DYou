import { describe, expect, it } from 'vitest'
import { coatIn, goesUnder, onlySleeve, openCoat, openingOf, underCoat } from '@/bake/coat'
import { wholeTights } from '@/bake/tights'
import type { Look } from '@/bake/look'
import { ARM_L, LEG_L, LEG_R, TRUNK } from '@/fit/shell'

const W = 80
const H = 100

/** A roll of which every cell is there, from `high` metres down to `low`. */
function look(part: number, high: number, low: number, label: (c: number, r: number) => number | null): Look {
  const n = W * H
  const labels = Array.from({ length: n }, (_, i) => label(i % W, (i / W) | 0))
  return {
    roll: { part, columns: W, rows: H, high, low, triangle: new Int32Array(n), b1: new Float32Array(n), b2: new Float32Array(n), near: new Int32Array(n), arc: new Float32Array(n), girth: new Float32Array(H) },
    known: Uint8Array.from(labels, (l) => (l === null ? 0 : 1)),
    firm: Uint8Array.from(labels, (l) => (l === null ? 0 : 1)),
    mixed: new Uint8Array(n),
    label: Int8Array.from(labels, (l) => l ?? -1),
    // the coat is black and the trousers are red
    own: Float32Array.from({ length: n * 3 }, (_, o) => (labels[(o / 3) | 0] === 1 && o % 3 === 0 ? 0.4 : 0.02)),
    hint: new Uint8Array(n),
  } as Partial<Look> as Look
}

const garments = [{ slot: 'top' as const }, { slot: 'bottom' as const }]
const legs = (deep: number) => [LEG_L, LEG_R].map((part) => look(part, 0.8, 0.1, (c, r) => (c < 20 || c > 60 ? null : c < 32 && r < deep ? 0 : 1)))

describe('coats', () => {
  it('finds a top that hangs in front of the legs, and its hem', () => {
    const coat = coatIn([look(TRUNK, 1.4, 0.8, () => 0), ...legs(50)], garments, 0.8)
    expect(coat?.garment).toBe(0)
    expect(coat?.hem).toBeGreaterThan(0.43)
    expect(coat?.hem).toBeLessThan(0.5)
  })

  it('leaves shirts alone that end at the hips', () => {
    expect(coatIn([look(TRUNK, 1.4, 0.8, () => 0), ...legs(5)], garments, 0.8)).toBeNull()
  })

  it('takes the coat off the legs and nothing else', () => {
    const [leg] = legs(50)
    underCoat([leg], 0)
    expect(leg.label.includes(0)).toBe(false)
    expect(leg.known[10 * W + 25]).toBe(0)
    expect(leg.known[10 * W + 40]).toBe(1)
    expect(leg.label[70 * W + 25]).toBe(1)
  })

  it('opens the front between calm edges and keeps the back closed', () => {
    const trunk = look(TRUNK, 1.4, 0.3, () => 0)
    trunk.open = Uint8Array.from({ length: W * H }, (_, i) => (i / W >= 45 && i / W < 80 && i % W >= 34 + (i & 1) && i % W < 48 ? 1 : 0))
    const edges = openingOf(trunk.open, W, H, 40)!
    expect(edges.left[60]).toBeGreaterThan(33)
    expect(edges.left[60]).toBeLessThan(37)
    // it goes on to the hem, where the photo shows nothing
    expect(edges.right[99]).toBeGreaterThan(45)
    const back = { label: trunk.label.slice(), tone: new Float32Array(W * H * 3) }
    expect(openCoat(trunk, back, 0, 40)).toBe(true)
    expect(back.label[60 * W + 40]).toBe(-1)
    expect(back.label[60 * W + 5]).toBe(0)
    expect(back.label[30 * W + 40]).toBe(0)
  })

  it('has no step in its front edge where the tube begins, and trousers below that edge', () => {
    // the trunk shows the trousers from row 25 on between the columns 32 and 48, the tube from row 40 on between 26 and 54
    const trunk = look(TRUNK, 1.4, 0.3, (c, r) => (r >= 25 && r < 40 && c >= 32 && c < 48 ? 1 : 0))
    trunk.open = Uint8Array.from({ length: W * H }, (_, i) => (i / W >= 40 && i % W >= 26 && i % W < 54 ? 1 : 0))
    const back = { label: trunk.label.slice(), tone: new Float32Array(W * H * 3) }
    openCoat(trunk, back, 0, 40, 1, [0.02, 0.02, 0.02])
    const width = (r: number) => back.label.subarray(r * W, (r + 1) * W).reduce((n, l) => n + (l === 0 ? 0 : 1), 0)
    for (let r = 28; r < 60; r++) expect(Math.abs(width(r + 1) - width(r))).toBeLessThan(3)
    const under = look(TRUNK, 1.4, 0.3, (c, r) => (r >= 25 && r < 40 && c >= 32 && c < 48 ? 1 : 0))
    const below = { label: under.label.slice(), tone: new Float32Array(W * H * 3) }
    goesUnder(under, below, 1, 0, [0.4, 0.02, 0.02])
    for (let r = 28; r < 40; r++) for (let c = 0; c < W; c++) if (back.label[r * W + c] === 1) expect(below.label[r * W + c]).toBe(1)
  })

  it('stays closed where the photo shows it closed', () => {
    const trunk = look(TRUNK, 1.4, 0.3, () => 0)
    trunk.open = new Uint8Array(W * H)
    expect(openCoat(trunk, { label: trunk.label.slice(), tone: new Float32Array(W * H * 3) }, 0, 40)).toBe(false)
  })
})

describe('tights', () => {
  it('have no holes where the skin shines through', () => {
    const leg = look(LEG_L, 0.8, 0.1, (c, r) => (r < 5 ? null : c > 35 && c < 50 && r < 40 ? -1 : 3))
    wholeTights([leg], 3)
    expect(leg.label.includes(-1, 5 * W)).toBe(false)
  })

  it('leave the knee above a sock bare', () => {
    const leg = look(LEG_L, 0.8, 0.1, (_, r) => (r < 60 ? -1 : 3))
    wholeTights([leg], 3)
    expect(leg.label[40 * W + 40]).toBe(-1)
    expect(leg.label[70 * W + 40]).toBe(3)
  })
})

it('lets no vest come out of the sleeve of an open jacket, but a long sleeve below a short one', () => {
  // 0 is the vest or the long sleeve, 2 the jacket or the short sleeve
  const vest = look(ARM_L, 1.4, 1, (c, r) => (c < 15 && r < 40 ? 0 : c < 60 && r < 80 ? 2 : null))
  const back = { label: Int8Array.from({ length: W * H }, (_, i) => (i % W < 15 || i % W > 70 ? 0 : 2)), tone: new Float32Array(W * H * 3) }
  onlySleeve(vest, back, 2, new Set([0, 2]), [0.5, 0.5, 0.5])
  expect(back.label.subarray(0, 80 * W).every((l) => l === 2)).toBe(true)
  expect(vest.known[20 * W + 5]).toBe(0)
  const tee = look(ARM_L, 1.4, 1, (c, r) => (c > 60 ? null : r < 30 ? 2 : 0))
  const under = { label: Int8Array.from({ length: W * H }, (_, i) => (i < 30 * W ? 2 : 0)), tone: new Float32Array(W * H * 3) }
  onlySleeve(tee, under, 2, new Set([0, 2]), [0.5, 0.5, 0.5])
  expect(under.label[60 * W + 5]).toBe(0)
})
