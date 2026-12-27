import { describe, expect, it } from 'vitest'
import { openBehind } from '@/bake/opening'

const W = 200
const H = 220
const JACKET = [0.05, 0.045, 0.05]
const SHIRT = [0.6, 0.58, 0.52]

/** A dark jacket that is open over a white shirt, wide at the neck and at the hem and narrow on the chest. */
const opening = (r: number) => {
  const half = r < 90 ? 34 - r * 0.3 : 7 + (r - 90) * 0.12
  return [100 - half, 100 + half]
}

const at = (r: number, c: number) => r * W + c

/** The trunk as the photo shows it when `hides` lies in front, with the tones that a plain fill gives the hidden part: jacket. */
function trunk(hides: (r: number, c: number) => boolean, shirt = (r: number, c: number) => c >= opening(r)[0] && c <= opening(r)[1]) {
  const cells = W * H
  const look = { roll: { columns: W, rows: H, triangle: new Int32Array(cells).fill(1) } as never, known: new Uint8Array(cells), own: new Float32Array(cells * 3) }
  const back = { label: new Int8Array(cells), tone: new Float32Array(cells * 3) }
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const i = at(r, c)
      back.tone.set(JACKET, i * 3)
      if (c < 40 || c > 160 || hides(r, c)) continue
      look.known[i] = 1
      const colour = shirt(r, c) ? SHIRT : JACKET
      look.own.set(colour, i * 3)
      back.tone.set(colour, i * 3)
    }
  return { look, back, shirtAt: (r: number, c: number) => back.tone[at(r, c) * 3] > 0.3 }
}

describe('an open jacket', () => {
  it('stays open behind a hand at the chin and a crossed arm', () => {
    const { look, back, shirtAt } = trunk((r, c) => (r < 60 && Math.abs(c - 95) < 26) || (r > 70 && r < 130))
    const marked: Parameters<typeof openBehind>[1] = back
    expect(openBehind(look, marked, [JACKET])).toBeGreaterThan(1500)
    // so that the collar of the jacket does not run on over it
    expect([30, 100].map((r) => [70, 100].map((c) => marked.shirt![at(r, c)]))).toEqual([[0, 1], [0, 1]])
    for (const r of [4, 20, 40, 55, 80, 100, 120]) {
      expect(shirtAt(r, 100)).toBe(true)
      const [from, to] = opening(r)
      for (const c of [from - 9, to + 9]) expect(shirtAt(r, Math.round(c))).toBe(false)
      const width = Array.from({ length: W }, (_, c) => c).filter((c) => shirtAt(r, c)).length
      expect(Math.abs(width - (to - from)), `row ${r}: ${width} instead of ${to - from}`).toBeLessThan(9)
    }
  })

  it('is found across the shadow line of the arm', () => {
    const { look, back, shirtAt } = trunk((r) => r > 70 && r < 130)
    for (let r = 130; r < 138; r++)
      for (let c = 40; c <= 160; c++) {
        look.own.set(JACKET, at(r, c) * 3)
        back.tone.set(JACKET, at(r, c) * 3)
      }
    expect(openBehind(look, back, [JACKET])).toBeGreaterThan(500)
    expect(shirtAt(100, 100)).toBe(true)
  })

  it('takes in a narrow strip that is lost in the calm tones', () => {
    const { look, back, shirtAt } = trunk((r) => (r > 30 && r < 80) || (r > 100 && r < 140))
    // between the two hidden parts the calm tone is hardly paler than the jacket
    for (let r = 80; r <= 100; r++) for (let c = 80; c < 120; c++) back.tone.set(JACKET.map((v) => v * 1.5), at(r, c) * 3)
    openBehind(look, back, [JACKET])
    const middle = (r: number) => {
      const row = Array.from({ length: W }, (_, c) => c).filter((c) => shirtAt(r, c))
      return row.length
    }
    for (const r of [70, 110]) expect(middle(r)).toBeLessThan(28)
    expect(middle(70)).toBeGreaterThan(8)
  })

  it('is also the way of a scarf behind the hands, whose ends hang apart over a closed coat', () => {
    // with flecks in the colour of the coat, and a slit in the coat far below
    const scarf = (r: number, c: number) => {
      if (r < 50) return Math.abs(c - 100) < 34
      if (r < 145) return Math.abs(c - 100) < 22 && !(r % 9 < 2 && c % 9 < 2)
      if (r < 175) return Math.abs(Math.abs(c - 100) - 18) < 7
      return r > 200 && Math.abs(c - 100) < 6
    }
    const { look, back, shirtAt } = trunk((r) => r > 50 && r < 112, scarf)
    expect(openBehind(look, back, [JACKET])).toBeGreaterThan(1500)
    for (const r of [55, 80, 105]) expect([60, 100, 140].map((c) => shirtAt(r, c)), `row ${r}`).toEqual([false, true, false])
    for (const r of [160, 188]) expect(shirtAt(r, 100)).toBe(false)
  })

  it('only gets wider towards the neck, whatever a shadow beside the collar says', () => {
    // one side of the collar is seen from the top on, with a shadow beside it, and the other one from row 24 on
    const [left, right] = [(r: number) => 66 + r * 0.3, (r: number) => 134 - r * 0.3]
    const shown = (r: number, c: number) => (r < 44 && c < left(r) + 16) || (r >= 24 && r < 44 && c > right(r) - 10) || r >= 100
    const { look, back, shirtAt } = trunk((r, c) => !shown(r, c), (r, c) => c >= opening(r)[0] && c <= opening(r)[1] && !(r < 24 && c > left(r) + 10))
    expect(openBehind(look, back, [JACKET])).toBeGreaterThan(1000)
    for (const r of [2, 8, 16, 22, 30, 60]) expect([90, 100, 116].map((c) => shirtAt(r, c)), `row ${r}`).toEqual([true, true, r < 40 || shirtAt(r, 116)])
  })

  it('leaves a jacket alone that the photo shows closed', () => {
    // a collar at the neck and a shirt below the last button, and in between the closed front, half behind an arm
    const { look, back } = trunk((r, c) => r > 80 && r < 120 && c < 90, (r, c) => (r < 40 || r > 170) && c >= opening(r)[0] && c <= opening(r)[1])
    const was = back.tone.slice()
    expect(openBehind(look, back, [JACKET])).toBe(0)
    expect(back.tone).toEqual(was)
  })

  it('leaves stripes, a print on the belly and a pocket square alone', () => {
    const arm = (r: number) => r > 90 && r < 120
    for (const shirt of [
      (r: number) => r % 24 < 9,
      (r: number, c: number) => r > 60 && r < 160 && Math.abs(c - 100) < 25,
      (r: number, c: number) => (r > 130 && Math.abs(c - 100) < 25) || (r > 20 && r < 34 && c > 118 && c < 134),
    ]) {
      const { look, back } = trunk(arm, shirt)
      const was = back.tone.slice()
      expect(openBehind(look, back, [JACKET])).toBe(0)
      expect(back.tone).toEqual(was)
    }
  })
})
