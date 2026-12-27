import { describe, expect, it } from 'vitest'
import { innerAreas } from '@/bake/inner'
import { bareArms } from '@/bake/back'
import { bareTwin, hiddenSleeves, lostSleeve, mirrorSleeve, offTheArms, offTheLegs, plainSleeves, shortSleeves } from '@/bake/sleeves'
import { ARM_L, ARM_R, LEG_L, LEG_R, TRUNK } from '@/fit/shell'

const [W, H] = [40, 60]

/** Rolls of both arms. `skin` tells whether the photo shows the right one bare. */
function arms(skin: boolean) {
  const looks = Array.from({ length: 8 }, () => ({ roll: { columns: W, rows: H, triangle: new Int32Array(W * H) } as never as { columns: number; rows: number; triangle: Int32Array }, known: new Uint8Array(W * H), firm: new Uint8Array(W * H), label: new Int8Array(W * H).fill(-1) }))
  const backs = looks.map(() => ({ label: new Int8Array(W * H).fill(-1), tone: new Float32Array(W * H * 3) }))
  for (let i = 0; i < W * H; i++) {
    looks[ARM_L].known[i] = i % W < W / 2 ? 1 : 0
    // the sleeve ends before the hand
    if (i < W * 50) {
      looks[ARM_L].label[i] = backs[ARM_L].label[i] = 1
      backs[ARM_L].tone.set([(i % W) / W, 0.2, 0.1], i * 3)
    }
    if (skin) looks[ARM_R].known[i] = i % W < W / 2 ? 1 : 0
  }
  return { looks: looks as never as Parameters<typeof mirrorSleeve>[0], backs }
}

describe('sleeves', () => {
  it('dress the arm that the photo does not show like the other one', () => {
    const { looks, backs } = arms(false)
    expect(lostSleeve(looks, backs, new Set([1]))).toBe(1)
    mirrorSleeve(looks, backs, 1, new Set([1]))
    const { label, tone } = backs[ARM_R]
    expect(label[10 * W + 5]).toBe(1)
    expect(label[55 * W + 5]).toBe(-1)
    // left and right change places
    expect(tone[(10 * W + 5) * 3]).toBeCloseTo((W - 1 - 5) / W, 1)
  })

  it('dress a hidden leg in trousers, not in the shoe of which alone the photo shows a bit', () => {
    const { looks, backs } = arms(false)
    // trousers (1) with a shoe (2) on the leg in front, and nothing but that shoe on the one behind
    ;[looks[LEG_R], backs[LEG_R]] = [looks[ARM_L], backs[ARM_L]]
    backs[LEG_L].label.fill(2)
    looks[LEG_L].known.fill(1, 56 * W)
    looks[LEG_L].label.fill(2, 56 * W)
    mirrorSleeve(looks, backs, 0, new Set([1]), [LEG_L, LEG_R])
    expect([5, 30, 48, 58].map((r) => backs[LEG_L].label[r * W + 5])).toEqual([1, 1, 1, 2])
  })

  it('are short on a top below an open shirt, but not below a vest', () => {
    const rows = 200
    const roll = { columns: W, rows, triangle: new Int32Array(W * rows) } as never
    const look = (label: number) => ({ roll, known: new Uint8Array(W * rows).fill(1), label: new Int8Array(W * rows).fill(label) })
    const looks: ReturnType<typeof look>[] = []
    // the left arm shows the sleeve of the shirt, the right one skin
    ;[looks[ARM_L], looks[ARM_R]] = [look(1), look(-1)]
    const hidden = hiddenSleeves(looks as never, 1)
    expect(hidden).toEqual([true, false])
    const backs: { label: Int8Array; tone: Float32Array }[] = []
    for (const part of [ARM_L, ARM_R]) backs[part] = { label: new Int8Array(W * rows).fill(-1), tone: new Float32Array(W * rows * 3) }
    shortSleeves(looks as never, backs, 0, [0.4, 0.4, 0.5], hidden)
    expect([5, 60, 120].map((r) => backs[ARM_L].label[r * W])).toEqual([0, 0, -1])
    expect(backs[ARM_L].tone[60 * W * 3 + 2]).toBeCloseTo(0.5)
    expect(bareArms([backs[ARM_L], backs[ARM_R]], [W, W])).toEqual([false, true])
  })

  it('are not made up below an open shirt when the other arm of the top is bare', () => {
    const { looks } = arms(false)
    const tops = new Set([1])
    // the photo shows nothing of the right arm, and the left one is bare
    expect(bareTwin(looks, [true, false], tops)).toBe(1)
    expect(bareTwin(looks, [false, false], tops)).toBe(-1)
    // the left arm wears the cloth itself
    expect(bareTwin(looks, [false, true], tops)).toBe(-1)
    // a little of the trunk beside the arm counts for nothing
    for (let i = 0; i < 0.01 * W * H; i++) [looks[ARM_R].known[i], looks[ARM_R].label[i]] = [1, 1]
    expect(bareTwin(looks, [true, false], tops)).toBe(1)
  })

  it('are never made of the trousers beside an arm', () => {
    const cells = () => ({ known: Uint8Array.from([1, 1, 1]), firm: Uint8Array.from([1, 1, 1]), label: Int8Array.from([0, 1, -1]), hint: Uint8Array.from([1, 2, 0]) })
    const looks = [ARM_L, ARM_L + 100].map((part) => ({ roll: { part }, ...cells() })) as never as Parameters<typeof offTheArms>[0]
    // garment 1 are the trousers, and the second look is no arm
    offTheArms(looks, new Set([1]))
    expect([...looks[0].label]).toEqual([0, -1, -1])
    expect([...looks[0].known]).toEqual([1, 0, 1])
    expect([...looks[0].hint!]).toEqual([1, 0, 0])
    expect([...looks[1].label]).toEqual([0, 1, -1])
  })

  it('are not told by a strip of the scarf beside them', () => {
    const { looks, backs } = arms(false)
    for (const [part, share, colour] of [[ARM_L, 0.5, 0.01], [ARM_R, 0.12, 0.7]] as const) {
      const look = looks[part] as unknown as { known: Uint8Array; label: Int8Array; own: Float32Array }
      look.own = new Float32Array(W * H * 3).fill(colour)
      for (let i = 0; i < W * 50; i++) {
        look.known[i] = i % W < W * share ? 1 : 0
        look.label[i] = backs[part].label[i] = 1
      }
    }
    expect(lostSleeve(looks, backs, new Set([1]))).toBe(1)
  })

  it('are taken from the other arm when one points at the camera and shows only its folds', () => {
    const { looks, backs } = arms(false)
    for (const part of [ARM_L, ARM_R]) {
      const look = looks[part] as unknown as { known: Uint8Array; label: Int8Array; own: Float32Array }
      look.own = new Float32Array(W * H * 3).fill(0.02)
      for (let i = 0; i < W * H; i++) {
        look.known[i] = i % W < W * (part === ARM_L ? 0.5 : 0.2) && (part === ARM_L || i < 0.4 * W * H) ? 1 : 0
        look.label[i] = backs[part].label[i] = 1
      }
    }
    expect(lostSleeve(looks, backs, new Set([1]))).toBe(1)
  })

  it('stay as the photo shows them when a lamp lights one of them down to the hand', () => {
    const { looks, backs } = arms(false)
    for (const [part, share, colour] of [[ARM_L, 0.5, [0.33, 0.22, 0.24]], [ARM_R, 0.2, [0.6, 0.3, 0.12]]] as const) {
      const look = looks[part] as unknown as { known: Uint8Array; label: Int8Array; own: Float32Array }
      look.own = Float32Array.from({ length: W * H * 3 }, (_, o) => colour[o % 3])
      for (let i = 0; i < W * H; i++) {
        look.known[i] = i % W < W * share ? 1 : 0
        look.label[i] = backs[part].label[i] = 1
      }
    }
    expect(lostSleeve(looks, backs, new Set([1]))).toBe(-1)
  })

  it('leave an arm alone that the photo shows bare', () => {
    const { looks, backs } = arms(true)
    expect(lostSleeve(looks, backs, new Set([1]))).toBe(-1)
  })

  it('are not made up for tops without any', () => {
    const { looks, backs } = arms(false)
    expect(lostSleeve(looks, backs, new Set([0]))).toBe(-1)
  })
})

describe('arms that lie outside the photo', () => {
  const [C, R] = [200, 160]
  /** A trunk with an armhole on either side. The photo shows the front between them; `at` tells what it shows in a cell. */
  function portrait(at: (row: number, column: number) => number, arm = 0) {
    const hole = (r: number, c: number) => Math.hypot(r - 50, c - 40) < 15 || Math.hypot(r - 50, c - 160) < 15
    const looks: { roll: never; known: Uint8Array; label: Int8Array }[] = []
    const backs: { label: Int8Array; tone: Float32Array }[] = []
    const triangle = Int32Array.from({ length: C * R }, (_, i) => (hole(Math.floor(i / C), i % C) ? -1 : 1))
    const label = Int8Array.from({ length: C * R }, (_, i) => at(Math.floor(i / C), i % C))
    looks[TRUNK] = { roll: { columns: C, rows: R, triangle } as never, known: Uint8Array.from({ length: C * R }, (_, i) => (triangle[i] > 0 && i % C >= 50 && i % C < 175 && i < C * 80 ? 1 : 0)), label }
    backs[TRUNK] = { label: label.slice(), tone: new Float32Array(C * R * 3) }
    for (const part of [ARM_L, ARM_R]) {
      looks[part] = { roll: { columns: W, rows: H, triangle: new Int32Array(W * H) } as never, known: new Uint8Array(W * H).fill(1, 0, arm), label: new Int8Array(W * H).fill(-1) }
      backs[part] = { label: new Int8Array(W * H).fill(-1), tone: new Float32Array(W * H * 3) }
    }
    return { looks, backs }
  }
  const usual = [[0.5, 0.1, 0.1], [0.7, 0.6, 0.5]]

  it('get plain sleeves below a blouse that reaches the armholes', () => {
    const { looks, backs } = portrait((r) => (r > 8 ? 1 : -1))
    expect(plainSleeves(looks, backs, new Set([1]), usual)).toBe(1)
    for (const part of [ARM_L, ARM_R]) {
      expect(backs[part].label.every((l) => l === 1)).toBe(true)
      expect(backs[part].tone[300]).toBeCloseTo(0.7)
    }
  })

  it('stay bare beside a top that shows the shoulder, and where the photo shows an arm', () => {
    const bare = portrait((r, c) => (r > 8 && Math.abs(c - 100) < 40 ? 1 : -1))
    expect(plainSleeves(bare.looks, bare.backs, new Set([1]), usual)).toBe(-1)
    const shown = portrait((r) => (r > 8 ? 1 : -1), 200)
    expect(plainSleeves(shown.looks, shown.backs, new Set([1]), usual)).toBe(-1)
    expect(shown.backs[ARM_L].label.every((l) => l === -1)).toBe(true)
  })
})

describe('the shirt in an open jacket', () => {
  /** Areas: 1 and 3 jacket, 2 what lies between them. */
  const ids = (from: number, to: number) => Uint16Array.from({ length: W * H }, (_, i) => (i % W < 4 || i % W >= W - 4 ? 0 : i % W < from ? 1 : i % W < to ? 2 : 3))
  const size = [0, 600, 800, 600]
  const same = (a: number, b: number) => a !== 2 && b !== 2
  const stands = (a: number, b: number) => a === 2 && b !== 2

  it('lies in the middle between two halves of one cloth', () => {
    expect([...innerAreas({ ids: ids(15, 25), size, same, stands }, W)]).toEqual([2])
  })

  it('goes on below an arm, where a lamp bleaches the jacket beside it', () => {
    const parts = ids(15, 25).map((a, i) => (a === 2 && i > 30 * W ? 4 : a))
    const beside = (a: number, b: number) => a === 2 && b !== 2 && b !== 4
    const input = { ids: parts, size: [0, 600, 300, 600, 290], same, stands: beside }
    expect([...innerAreas({ ...input, like: (a, b) => a === 4 && b === 2 }, W)]).toEqual([2, 4])
    expect([...innerAreas(input, W)]).toEqual([2])
  })

  it('is not the half of a jacket that a lamp lights', () => {
    expect(innerAreas({ ids: ids(24, 36), size, same, stands }, W).size).toBe(0)
    expect(innerAreas({ ids: ids(15, 25), size, same: () => false, stands }, W).size).toBe(0)
    expect(innerAreas({ ids: ids(15, 25), size, same, stands: () => false }, W).size).toBe(0)
  })
})

describe('a top that ends at the waist', () => {
  const [PINK, BLUE, PALE, RED] = [[0.7, 0.5, 0.45], [0.35, 0.45, 0.6], [0.42, 0.5, 0.6], [0.5, 0.05, 0.05]]
  /** The trunk with the top (0) above `hem` and the trousers (1) below, and a leg with three cells: trousers, a pale spot and something red. */
  const looksOf = (hem: number) => {
    const count = W * H
    const trunk = { roll: { part: TRUNK, columns: W, rows: H }, known: new Uint8Array(count).fill(1), firm: new Uint8Array(count), label: Int8Array.from({ length: count }, (_, i) => (i < hem * W ? 0 : 1)), own: new Float32Array(count * 3) }
    const leg = { roll: { part: LEG_L, columns: 3, rows: 1 }, known: Uint8Array.from([1, 1, 1]), firm: Uint8Array.from([1, 1, 1]), label: Int8Array.from([1, 0, 0]), own: Float32Array.from([...BLUE, ...PALE, ...RED]) }
    return [trunk, leg] as never as Parameters<typeof offTheLegs>[0]
  }
  it('has nothing on the legs, where a pale spot belongs to the trousers', () => {
    const looks = looksOf(20)
    offTheLegs(looks, new Set([0]), [PINK, BLUE])
    expect([...looks[1].label]).toEqual([1, 1, -1])
    expect([...looks[1].known]).toEqual([1, 1, 0])
  })
  it('is left alone where it hangs over the hips', () => {
    const looks = looksOf(H - 5)
    offTheLegs(looks, new Set([0]), [PINK, BLUE])
    expect([...looks[1].label]).toEqual([1, 0, 0])
  })
})
