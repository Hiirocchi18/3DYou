import { describe, expect, it } from 'vitest'
import { backOf, bareArms, closeBoots, neckline, openArms, type Back } from '@/bake/back'
import { cutsOf } from '@/bake/cuts'
import { CUT } from '@/bake/edge'
import { foldBehind } from '@/bake/foldBehind'
import { shoesOn } from '@/bake/last'
import type { Look } from '@/bake/look'
import { emptyFill, type Fill } from '@/bake/quilt'
import { CELL, type Roll } from '@/bake/unroll'
import { plane } from '@/core/image'
import type { FoundGarment } from '@/fit/garments'
import { FOOT_L, LEG_L, TRUNK, type Shell } from '@/fit/shell'

function rollOf(part: number, columns: number, rows: number): Roll {
  const cells = columns * rows
  return { part, columns, rows, triangle: new Int32Array(cells), b1: new Float32Array(cells), b2: new Float32Array(cells), near: Int32Array.from({ length: cells }, (_, i) => i), arc: new Float32Array(cells), girth: new Float32Array(rows).fill(1), high: 1, low: 0 }
}

function lookOf(roll: Roll, label: (c: number, r: number) => number, known: (c: number, r: number) => boolean): Look {
  const cells = roll.columns * roll.rows
  const cell = <T>(f: (c: number, r: number) => T) => (_: unknown, i: number) => f(i % roll.columns, (i / roll.columns) | 0)
  return {
    roll,
    known: Uint8Array.from({ length: cells }, cell((c, r) => (known(c, r) ? 1 : 0))),
    firm: new Uint8Array(cells),
    mixed: new Uint8Array(cells),
    x: new Float32Array(cells),
    y: new Float32Array(cells),
    around: new Float32Array(cells),
    along: new Float32Array(cells),
    label: Int8Array.from({ length: cells }, cell(label)),
    lit: new Float32Array(cells * 3).fill(1),
    own: new Float32Array(cells * 3).fill(0.3),
    lab: new Float32Array(cells * 3),
    soft: new Float32Array(cells * 3).fill(0.3),
  }
}

const backOfLook = (look: Look): Back => ({ label: look.label.slice(), tone: new Float32Array(look.label.length * 3).fill(0.3) })

function itself({ roll }: Look): Fill {
  const fill = emptyFill(roll.columns * roll.rows)
  fill.share.forEach((_, i) => {
    fill.c1[i] = i % roll.columns
    fill.r1[i] = (i / roll.columns) | 0
    fill.share[i] = 1
  })
  return fill
}

/** Places of the cells of a roll around a tube. */
const tube = ({ columns, rows }: Look['roll']) => {
  const wide = (columns * CELL) / (2 * Math.PI)
  const turn = (i: number) => ((i % columns) / columns) * 2 * Math.PI
  return [(i: number) => wide * Math.sin(turn(i)), (i: number) => -Math.floor(i / columns) * CELL, (i: number) => wide * Math.cos(turn(i))].map((at) => Float32Array.from({ length: columns * rows }, (_, i) => at(i)))
}

describe('the edge of a garment', () => {
  const [W, H] = [60, 80]
  // a hem at row 40 with teeth of three cells, whose outermost cells mix with the background
  const look = lookOf(rollOf(TRUNK, W, H), (c, r) => (r < 40 + ((c >> 1) % 2 ? 1 : -2) ? 0 : -1), () => true)
  look.label.forEach((l, i) => {
    if (l === 0 && look.label[i + W] !== 0) look.mixed[i] = 1
  })
  const garment: FoundGarment = { id: 'photo:top', label: 'Top', slot: 'top', layer: 1, share: plane(1, 1) } as FoundGarment
  const [cut] = cutsOf(0, garment, [garment], [backOfLook(look)], [itself(look)], { corners: new Float32Array(0), rolls: [look.roll], skirt: null }, [look], 0.8, () => () => tube(look.roll))

  it('is an even line instead of a staircase', () => {
    const line = Array.from({ length: W }, (_, c) => {
      let r = 0
      while (r < H && cut.mask[r * W + c] > 0.5) r++
      const [a, b] = [cut.mask[(r - 1) * W + c], cut.mask[r * W + c]]
      return r - 1 + (a - 0.5) / (a - b)
    })
    expect(Math.max(...line) - Math.min(...line)).toBeLessThan(1)
    expect(Math.abs(line[10] - 39.5)).toBeLessThan(2)
  })

  it('takes its colour from inside the cloth', () => {
    for (let i = 0; i < W * H; i++) {
      if (cut.mask[i] < 0.5) continue
      expect(cut.fill.share[i]).toBeGreaterThan(0)
      const from = cut.fill.r1[i] * W + cut.fill.c1[i]
      expect(look.label[from]).toBe(0)
      expect(look.mixed[from]).toBe(0)
    }
  })

  it('goes on beyond the end of a part, or the seam to the next one would show holes', () => {
    // a sleeve whose lower end is the hem, or none at all, and whose roll ends at a slant at the armhole
    for (const hem of [50, H]) {
      const roll = rollOf(TRUNK, W, H)
      const end = (c: number) => 12 + Math.abs((c % 20) - 10)
      const sleeve = lookOf(roll, (c, r) => (r < end(c) ? -2 : r < hem ? 0 : -1), (c, r) => r >= end(c))
      for (let i = 0; i < W * H; i++) if (((i / W) | 0) < end(i % W)) roll.triangle[i] = -1
      const [{ mask }] = cutsOf(0, garment, [garment], [backOfLook(sleeve)], [itself(sleeve)], { corners: new Float32Array(0), rolls: [roll], skirt: null }, [sleeve], 0.8, () => () => tube(roll))
      for (let c = 0; c < W; c++) for (let r = end(c) - 2; r < 40; r++) expect(mask[r * W + c], `${c} ${r}`).toBeGreaterThan(CUT)
    }
  })
})

describe('the hidden side', () => {
  it('closes a boot below its upper edge', () => {
    const look = lookOf(rollOf(LEG_L, 20, 60), (_, r) => (r < 10 ? -1 : r > 25 && r < 30 ? -1 : 0), () => true)
    const back = backOfLook(look)
    closeBoots(look, back, 0)
    for (let r = 0; r < 60; r++) for (let c = 0; c < 20; c++) expect(back.label[r * 20 + c]).toBe(r < 10 ? -1 : 0)
  })

  it('leads an open neckline around the back without a step', () => {
    const [W, H] = [120, 160]
    const roll = rollOf(TRUNK, W, H)
    // armholes on both sides
    for (let r = 50; r < 80; r++) for (const c of [30, 31, 32, 88, 89, 90]) roll.triangle[r * W + c] = -1
    const front = (c: number) => c > 40 && c < 80
    const look = lookOf(roll, (c, r) => (front(c) && r < 25 ? -1 : 0), (c) => front(c))
    const label = look.label.slice()
    neckline(look, label)
    const top = Array.from({ length: W }, (_, c) => {
      let r = 0
      while (label[r * W + c] < 0) r++
      return r
    })
    top.forEach((r, c) => expect(Math.abs(r - top[(c + 1) % W])).toBeLessThanOrEqual(3))
    expect(top[0]).toBeGreaterThan(10)
  })

  it('leads the collar of a shirt around the neck as high as it stands beside it, with the edge of its fold', () => {
    const [W, H] = [120, 160]
    const roll = rollOf(TRUNK, W, H)
    for (let r = 50; r < 80; r++) for (const c of [30, 31, 32, 88, 89, 90]) roll.triangle[r * W + c] = -1
    const front = (c: number) => c > 32 && c < 88
    // open at the throat, and up on the neck at both sides, or no higher than any jumper
    for (const [high, collar] of [[16, true], [26, false]] as const) {
      const edge = (c: number) => Math.max(high, 45 - 1.6 * Math.abs(c - 60))
      const look = lookOf(roll, (c, r) => (front(c) && r >= edge(c) ? 0 : front(c) ? -1 : 0), (c) => front(c))
      const label = look.label.slice()
      const tone = new Float32Array(W * H * 3).fill(0.3)
      expect(neckline(look, label, { garment: 0, colour: [0.3, 0.3, 0.3], tone })).toBe(collar)
      const top = Array.from({ length: W }, (_, c) => label.findIndex((l, i) => i % W === c && l === 0) / W | 0)
      expect(Math.abs(top[0] - (collar ? high : 28))).toBeLessThan(4)
      const back: Back = { label, tone, folded: collar }
      foldBehind(look, back, new Set([0]))
      const rows = Array.from({ length: H }, (_, r) => tone[r * W * 3])
      expect(Math.min(...rows) < 0.2).toBe(collar)
      if (!collar) continue
      const lower = rows.indexOf(Math.min(...rows))
      expect(lower - top[0]).toBeGreaterThan(15)
      expect(lower - top[0]).toBeLessThan(27)
      // the photo knows better where it shows the cloth
      for (let i = 0; i < W * H; i++) if (look.known[i]) expect(tone[i * 3]).toBeCloseTo(0.3)
    }
  })

  it('has the usual colour far below a lit spot', () => {
    const [W, H] = [60, 160]
    const roll = rollOf(LEG_L, W, H)
    roll.arc.forEach((_, i) => (roll.arc[i] = ((i % W) / W) * 0.4))
    roll.girth.fill(0.4)
    const look = lookOf(roll, () => 0, (c, r) => c > 20 && c < 40 && r < 20)
    const lit = [0.4, 0.52, 0.64]
    look.own.forEach((_, i) => (look.own[i] = lit[i % 3]))
    const jeans = [0.2, 0.26, 0.33]
    const { tone } = backOf(look, [jeans])
    const green = (row: number) => tone[(row * W + 30) * 3 + 1]
    expect(green(10)).toBeCloseTo(lit[1], 2)
    expect(green(24)).toBeGreaterThan(0.45)
    expect(green(150)).toBeCloseTo(jeans[1], 2)
  })

  it('leaves room for bare arms', () => {
    const [W, H] = [100, 100]
    const roll = rollOf(TRUNK, W, H)
    for (let r = 20; r < 40; r++) for (let c = 70; c < 80; c++) roll.triangle[r * W + c] = -1
    const look = lookOf(roll, () => 0, () => false)
    const back = backOfLook(look)
    const arm = (label: number): Back => ({ label: new Int8Array(1000).fill(label), tone: new Float32Array(3000) })
    openArms(look, back, bareArms([arm(-1), arm(0)]))
    expect(back.label[30 * W + 83]).toBe(-1)
    expect(back.label[30 * W + 20]).toBe(0)
    // the edge of a strap that the photo shows only at a grazing angle stays
    look.hint = Uint8Array.from(look.known, (_, i) => (i === 30 * W + 83 ? 1 : 0))
    const told = backOfLook(look)
    openArms(look, told, bareArms([arm(-1), arm(0)]))
    expect(told.label[30 * W + 83]).toBe(0)
    expect(told.label[31 * W + 83]).toBe(-1)
  })
})

describe('shoes', () => {
  // a foot of 25 cm with a hollow arch and toes that taper
  const rows = 60
  const turns = 40
  const at = (r: number, k: number): [number, number, number] => {
    const s = r / (rows - 1)
    const end = Math.sqrt(Math.max(0, 1 - (2 * s - 1) ** 8))
    const a = (k / turns) * 2 * Math.PI
    const arch = 0.012 * Math.sin(Math.PI * s)
    const high = 0.07 - 0.05 * s
    return [0.1 + 0.035 * end * Math.sin(a), arch + (high / 2) * (1 + end * Math.cos(a)), -0.05 + 0.25 * s]
  }
  const points = new Float32Array(rows * turns * 3)
  const list: number[] = []
  for (let r = 0; r < rows; r++)
    for (let k = 0; k < turns; k++) {
      points.set(at(r, k), (r * turns + k) * 3)
      const [a, b] = [r * turns + k, r * turns + ((k + 1) % turns)]
      if (r) list.push(a, b, a - turns, b, b - turns, a - turns)
    }
  const triangles = Uint32Array.from(list)
  const shell = { triangles, partOf: new Uint8Array(triangles.length / 3).fill(FOOT_L) } as Shell
  const out = shoesOn({ shell, body: points }, points)

  it('have a flat sole below the foot', () => {
    for (let i = 1; i < out.length; i += 3) expect(out[i]).toBeGreaterThan(-0.0121)
    // under the middle of the foot, arch included, everything lies on the ground
    for (let r = 6; r < rows - 6; r++) for (let k = turns / 2 - 2; k <= turns / 2 + 2; k++) expect(out[(r * turns + k) * 3 + 1]).toBeCloseTo(-0.012, 4)
  })

  it('leave room for the toes', () => {
    const length = (p: Float32Array) => {
      const z = [...p].filter((_, i) => i % 3 === 2)
      return Math.max(...z) - Math.min(...z)
    }
    expect(length(out) - length(points)).toBeGreaterThan(0.01)
    expect(length(out) - length(points)).toBeLessThan(0.05)
    expect(out.every(Number.isFinite)).toBe(true)
  })
})

describe('covered shoulders', () => {
  it('lie under the jacket although hair hides them', () => {
    const [W, H] = [120, 160]
    const roll = rollOf(TRUNK, W, H)
    for (let r = 50; r < 80; r++) for (const c of [30, 31, 32, 88, 89, 90]) roll.triangle[r * W + c] = -1
    // skin down to row 66 in the middle, hair beside it over the shoulders, cloth from row 80 on
    const look = lookOf(roll, (_, r) => (r < 66 ? -1 : 0), (c, r) => (c > 45 && c < 75) || (r > 80 && c > 34 && c < 86))
    const label = look.label.slice()
    neckline(look, label, { garment: 0, colour: [0.1, 0.1, 0.1], tone: new Float32Array(W * H * 3) })
    const top = (c: number) => label.findIndex((l, i) => i % W === c && l === 0) / W
    expect(top(60)).toBeGreaterThan(60)
    for (const c of [28, 34, 86, 92, 0]) expect(top(c)).toBeLessThan(30)
  })
})
