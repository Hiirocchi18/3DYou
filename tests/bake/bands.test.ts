import { describe, expect, it } from 'vitest'
import type { Back } from '@/bake/back'
import { edgeRows, joinBands, movedBands, runBands } from '@/bake/bands'
import type { Look } from '@/bake/look'
import { ARM_L, ARM_R, TRUNK } from '@/fit/shell'

const [W, H] = [60, 120]
const HEM = (c: number) => 80 + Math.round(6 * Math.sin((c / W) * 2 * Math.PI))
const cloth = [0.6, 0.6, 0.6]
const blue = [0.05, 0.1, 0.4]

/** A white sleeve with a blue band between 5 and 10 rows above a slanted hem. */
function sleeve(part: number, seen: (c: number) => boolean): { look: Look; back: Back } {
  const at = <T>(f: (c: number, r: number) => T) => Array.from({ length: W * H }, (_, i) => f(i % W, (i / W) | 0))
  const known = Uint8Array.from(at((c) => (seen(c) ? 1 : 0)))
  const label = Int8Array.from(at((c, r) => (r <= HEM(c) ? 0 : -1)))
  const own = Float32Array.from(at((c, r) => (HEM(c) - r >= 5 && HEM(c) - r < 10 ? blue : cloth)).flat())
  return { look: { roll: { part, columns: W, rows: H, triangle: new Int32Array(W * H) }, known, own, mixed: new Uint8Array(W * H) } as unknown as Look, back: { label, tone: Float32Array.from(at(() => cloth).flat()) } }
}

describe('bands at the end of sleeves', () => {
  it('keep their distance from the hem behind the arm, and show on the other one', () => {
    const [left, right] = [sleeve(ARM_L, (c) => c > 15 && c < 45), sleeve(ARM_R, () => false)]
    expect(edgeRows(left.back.label, 0, W)[15]).toBe(86)
    runBands([left.look, right.look], [left.back, right.back], 0)
    for (const { back } of [left, right]) {
      const i = (d: number) => ((HEM(3) - d) * W + 3) * 3
      expect(back.tone[i(7) + 2]).toBeCloseTo(0.4, 2)
      expect(back.tone[i(7)]).toBeCloseTo(0.05, 2)
      expect(back.tone[i(14)]).toBeCloseTo(0.6, 2)
    }
  })
})

describe('stripes aslant to the hem', () => {
  it('are found although no row shows them everywhere', () => {
    const [left, right] = [sleeve(ARM_L, (c) => c > 15 && c < 45), sleeve(ARM_R, () => false)]
    // two rows wide, and 12 rows lower at the one end of what the photo shows than at the other
    const from = (c: number) => 12 + Math.round((c - 30) * 0.4)
    left.look.own.set(Array.from({ length: W * H }, (_, i) => (HEM(i % W) - Math.floor(i / W) >= from(i % W) && HEM(i % W) - Math.floor(i / W) < from(i % W) + 3 ? blue : cloth)).flat())
    runBands([left.look, right.look], [left.back, right.back], 0)
    const at = (d: number) => right.back.tone[((HEM(3) - d) * W + 3) * 3 + 2]
    expect(Array.from({ length: 30 }, (_, d) => at(d)).filter((b) => Math.abs(b - 0.4) < 0.02).length).toBeGreaterThanOrEqual(3)
    expect(at(13)).toBeCloseTo(0.4, 1)
  })
})

describe('the band of a neckline', () => {
  /** Distance of a cell from the edge of a V whose sides fall two rows per column. */
  const deep = (c: number, r: number) => (r - (60 - 2 * Math.abs(c - W / 2))) / Math.sqrt(5)

  it('goes on around the neck as wide as it is in front, also beside a V', () => {
    const at = <T>(f: (c: number, r: number) => T) => Array.from({ length: W * H }, (_, i) => f(i % W, (i / W) | 0))
    const known = Uint8Array.from(at((c) => (c > 18 && c < 42 ? 1 : 0)))
    const label = Int8Array.from(at((c, r) => (deep(c, r) >= 0 ? 0 : -1)))
    const own = Float32Array.from(at((c, r) => (deep(c, r) < 6 ? blue : cloth)).flat())
    const look = { roll: { part: TRUNK, columns: W, rows: H, triangle: new Int32Array(W * H) }, known, own, mixed: new Uint8Array(W * H) } as unknown as Look
    const back = { label, tone: Float32Array.from(at(() => cloth).flat()) }
    runBands([look], [back], 0, true)
    // column 12 lies outside of what the photo shows, and its edge is in row 24
    expect(back.tone[(28 * W + 12) * 3 + 2]).toBeCloseTo(0.4, 2)
    expect(back.tone[(28 * W + 12) * 3]).toBeCloseTo(0.05, 2)
    expect(back.tone[(48 * W + 12) * 3]).toBeCloseTo(0.6, 2)
  })

  it('ends where the shirt begins in an open jacket', () => {
    const at = <T>(f: (c: number, r: number) => T) => Array.from({ length: W * H }, (_, i) => f(i % W, (i / W) | 0))
    // the photo shows both sides of a collar, and a hand hides the middle of the chest
    const known = Uint8Array.from(at((c) => ((c > 5 && c < 24) || (c > 38 && c < 55) ? 1 : 0)))
    const own = Float32Array.from(at((_, r) => (r >= 20 && r < 27 ? blue : cloth)).flat())
    const look = { roll: { part: TRUNK, columns: W, rows: H, triangle: new Int32Array(W * H) }, known, own, mixed: new Uint8Array(W * H) } as unknown as Look
    const bandAt = (shirt?: Uint8Array) => {
      const back: Back = { label: Int8Array.from(at((_, r) => (r >= 20 ? 0 : -1))), tone: Float32Array.from(at(() => cloth).flat()), shirt }
      runBands([look], [back], 0, true)
      return [30, 58].map((c) => back.tone[(23 * W + c) * 3 + 2])
    }
    const [middle, nape] = bandAt()
    expect(middle).toBeCloseTo(0.4, 2)
    expect(nape).toBeCloseTo(0.4, 2)
    const [throat, behind] = bandAt(Uint8Array.from(at((c, r) => (r > 24 && c > 24 && c < 38 ? 1 : 0))))
    expect(throat).toBeCloseTo(0.6, 2)
    expect(behind).toBeCloseTo(0.4, 2)
  })
})

describe('movedBands', () => {
  const [white, blue] = [[90, 0, 0], [60, -4, -27]]
  const best = Array.from({ length: 48 }, (_, d) => (d >= 6 && d < 14 ? blue : white))

  it('finds the bands of the other sleeve again above a hem that was guessed', () => {
    expect(movedBands(Array.from({ length: 48 }, (_, d) => (d < 18 ? null : d >= 24 && d < 32 ? blue : white)), best)).toBe(18)
  })

  it('knows nothing where no trace of them is seen', () => {
    expect(movedBands(Array.from({ length: 48 }, (_, d) => (d < 30 ? null : white)), best)).toBe(null)
  })
})

describe('joinBands', () => {
  it('takes the pale rows of a knitted band with its strong ones', () => {
    const [plain, pale, strong] = [[0.7, 0.7, 0.7], [0.55, 0.62, 0.75], [0.1, 0.2, 0.6]]
    const usual = Array.from({ length: 48 }, (_, d) => (d === 10 || d === 15 ? strong : d === 7 ? pale : plain))
    const colour = usual.map((c) => (c === strong ? c : null))
    joinBands(colour, usual, [87, 0, 0])
    expect(colour.map((c, d) => (c ? d : -1)).filter((d) => d >= 0)).toEqual([7, 10, 11, 12, 13, 14, 15])
  })
})
