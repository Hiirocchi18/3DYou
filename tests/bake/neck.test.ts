import { describe, expect, it } from 'vitest'
import type { Roll } from '@/bake/unroll'
import { collarLine, evenCollar, likeOtherSide, overShoulders, quietEdge, withoutDarkGaps, withoutDeepShade, withoutDips } from '@/bake/neck'
import { TRUNK } from '@/fit/shell'

describe('collarLine', () => {
  const W = 200
  it('cuts off a shard and keeps the collar', () => {
    const edge = Float32Array.from({ length: W }, (_, c) => (c > 60 && c < 68 ? 5 : c > 100 && c < 150 ? 20 : 30))
    const line = collarLine(edge)
    expect(line[64]).toBeGreaterThan(28)
    expect(line[125]).toBeCloseTo(20)
    expect(line[10]).toBeCloseTo(30)
  })

  it('leaves columns without cloth alone', () => {
    expect(collarLine(new Float32Array(W).fill(-1))[7]).toBe(-1)
  })
})

describe('withoutDips', () => {
  const W = 200
  const edge = Float32Array.from({ length: W }, (_, c) => (c >= 90 && c < 110 ? 45 : 20))

  it('lets a collar go on where hair hides it', () => {
    const line = withoutDips(edge, () => false)
    expect(line[100]).toBe(20)
    expect(line[10]).toBe(20)
  })

  it('leaves an open neck open', () => {
    expect(withoutDips(edge, (r, c) => c === 100 && r === 30)[100]).toBe(45)
    // wider than what hair hides
    const wide = Float32Array.from({ length: W }, (_, c) => (c >= 60 && c < 140 ? 45 : 20))
    expect(withoutDips(wide, () => false)[100]).toBe(45)
  })
})

describe('overShoulders', () => {
  it('keeps the opening of the front away from the armholes', () => {
    const line = overShoulders(Int16Array.from({ length: 200 }, (_, c) => (c >= 40 && c < 60 ? 50 : -1)))
    expect(line[50]).toBeLessThan(40)
    expect(line[70]).toBeGreaterThan(line[60])
    expect(line[70] - line[60]).toBeLessThan(15)
    expect(line[150]).toBe(Infinity)
  })
})

describe('withoutDarkGaps', () => {
  it('forgets the colour of light cloth between dark hair, not the cloth, and leaves a print', () => {
    const [W, H] = [80, 100]
    const known = Uint8Array.from({ length: W * H }, (_, i) => (i % W < 52 || (i % W < 60 && Math.floor(i / W) >= 20 && Math.floor(i / W) < 30) ? 1 : 0))
    const dark = (i: number) => (i % W >= 52 && i % W < 60 && Math.floor(i / W) >= 20 && Math.floor(i / W) < 30) || (i % W >= 20 && i % W < 28 && Math.floor(i / W) >= 50 && Math.floor(i / W) < 58)
    const own = Float32Array.from({ length: W * H * 3 }, (_, k) => (dark(Math.floor(k / 3)) ? 0.01 : 0.8))
    const label = new Int8Array(W * H)
    const tone = own.slice()
    withoutDarkGaps({ roll: { columns: W, rows: H } as Roll, known, firm: known.slice(), own }, { label, tone }, new Set([0]))
    const at = (c: number, r: number) => r * W + c
    expect(known[at(55, 25)]).toBe(0)
    expect(label[at(55, 25)]).toBe(0)
    expect(tone[at(55, 25) * 3]).toBeCloseTo(0.8)
    expect(known[at(24, 54)]).toBe(1)
    expect(known[at(30, 25)]).toBe(1)
  })
})

describe('quietEdge', () => {
  it('evens what nobody sees and leaves the rest', () => {
    const edge = Int16Array.from({ length: 100 }, (_, c) => (c < 40 ? 30 : c % 6 < 3 ? 20 : 26))
    const line = quietEdge(edge, (c) => c < 40)
    expect(line[39]).toBe(30)
    expect(Math.abs(line[70] - line[73])).toBeLessThan(1)
    expect(line[41]).toBeGreaterThan(line[70])
  })
})

describe('a collar that is half hidden', () => {
  const [W, H] = [240, 140]
  /** A collar that is lowest in front (column 120) and rises to both sides, as rows per column. */
  const collar = (c: number) => Math.round(60 - Math.min(40, Math.abs(c - 119.5) * 0.9))
  const at = (c: number, r: number) => r * W + c

  /** The neck in the sun, with the right side of the photo hidden from column 140 on: by a hand, or by the dark that the network takes for skin. */
  function neck(dark: boolean) {
    const look = { roll: { part: TRUNK, columns: W, rows: H, triangle: new Int32Array(W * H).fill(1) } as unknown as Roll, known: new Uint8Array(W * H), firm: new Uint8Array(W * H), own: new Float32Array(W * H * 3) }
    const back = { label: new Int8Array(W * H).fill(-1), tone: new Float32Array(W * H * 3) }
    for (let r = 0; r < H; r++)
      for (let c = 0; c < W; c++) {
        const cloth = r >= (c < 140 || c > 190 ? collar(c) : 62)
        const shade = c >= 140 && !cloth
        back.label[at(c, r)] = cloth ? 0 : -1
        // the cloth beside the dark lies in it as well
        if (cloth) back.tone.set(c < 140 ? [0.1, 0.02, 0.03] : [0.01, 0.01, 0.01], at(c, r) * 3)
        if (c < 60 || c > 180 || (shade && !dark)) continue
        look.known[at(c, r)] = look.firm[at(c, r)] = 1
        look.own.set(cloth ? [0.1, 0.02, 0.03] : shade ? [0.03, 0.02, 0.02] : [0.6, 0.4, 0.3], at(c, r) * 3)
      }
    return { look, back }
  }

  it('reaches as high as on the side that the photo shows', () => {
    for (const dark of [false, true]) {
      const { look, back } = neck(dark)
      evenCollar(look, back, new Set([0]))
      for (const c of [150, 165, 175, 185]) {
        const edge = Array.from({ length: H }, (_, r) => r).find((r) => back.label[at(c, r)] === 0)!
        expect(Math.abs(edge - collar(c)), `${dark ? 'dark' : 'hidden'}, column ${c}: ${edge} instead of ${collar(c)}`).toBeLessThan(5)
        if (c < 180) expect(back.tone[at(c, edge) * 3]).toBeCloseTo(0.1)
      }
      // and the lit neck stays bare
      expect(back.label[at(120, 40)]).toBe(-1)
    }
  })

  it('does not wear the earring of the other side', () => {
    const { look, back } = neck(false)
    for (let r = 0; r < H; r++) for (let c = 66; c < 72; c++) if (back.label[at(c, r)] === 0) back.tone.set([0.6, 0.4, 0.1], at(c, r) * 3)
    evenCollar(look, back, new Set([0]))
    for (let r = 0; r < 90; r++) for (let c = 160; c < 180; c++) if (back.label[at(c, r)] === 0) expect(back.tone[at(c, r) * 3 + 1], `column ${c}, row ${r}`).toBeLessThan(0.05)
  })

  it('stays low where the photo shows the bare neck', () => {
    const { look, back } = neck(true)
    for (let i = 0; i < W * H; i++) if (back.label[i] < 0) look.own.set([0.6, 0.4, 0.3], i * 3)
    evenCollar(look, back, new Set([0]))
    expect(back.label[at(165, 55)]).toBe(-1)
  })

  it('is no model for the other side where it is only a guess itself', () => {
    const edge = [10, 12, 14, 30, 30, 30]
    expect([...likeOtherSide(edge, () => false, () => true)]).toEqual([10, 12, 14, 14, 12, 10])
    expect([...likeOtherSide(edge, () => false, () => false)]).toEqual(edge)
    expect([...likeOtherSide(edge, (r, c) => c === 4 && r === 20, () => true)]).toEqual([10, 12, 14, 14, 30, 10])
  })

  it('forgets no skin that only lies in the shade', () => {
    const { look, back } = neck(true)
    for (let i = 0; i < W * H; i++) if (back.label[i] < 0 && i % W >= 140) look.own.set([0.25, 0.16, 0.12], i * 3)
    const was = look.known.slice()
    withoutDeepShade(look, back.label)
    expect(look.known).toEqual(was)
  })
})
