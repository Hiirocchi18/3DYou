import { describe, expect, it } from 'vitest'
import { armholes } from '@/bake/armhole'
import { bareArms, withoutCuffs } from '@/bake/back'
import { bareSkin } from '@/bake/look'
import { withoutSleeveStains } from '@/bake/underSleeve'
import type { Roll } from '@/bake/unroll'
import { ARM_R, TRUNK, type Shell } from '@/fit/shell'

const W = 60
const H = 100

/** An arm whose columns 30 to 49 only begin below the armhole, 15 rows further down. */
function armRoll(): Roll {
  const cells = W * H
  const triangle = Int32Array.from({ length: cells }, (_, i) => (i % W >= 30 && i % W < 50 && i < 15 * W ? -1 : 0))
  return { part: ARM_R, columns: W, rows: H, triangle, b1: new Float32Array(cells), b2: new Float32Array(cells), near: Int32Array.from(triangle.keys()), arc: new Float32Array(cells), girth: new Float32Array(H).fill(1), high: 1, low: 0 }
}

describe('a top without sleeves', () => {
  const roll = armRoll()
  const cells = W * H
  // the strap comes over the armhole, and a crossed arm has a piece of the belly on its wrist
  const label = Int8Array.from({ length: cells }, (_, i) => {
    const [c, r] = [i % W, Math.floor(i / W)]
    if (roll.triangle[i] < 0) return -2
    return (c >= 22 && c < 50 && r < 18) || (c < 10 && r > 80) ? 0 : -1
  })
  const known = Uint8Array.from(label, (l, i) => (l > -2 && i % W < 40 ? 1 : 0))

  it('leaves the arm bare although its strap reaches onto it', () => {
    expect(bareArms([{ label }], [W])).toEqual([true])
    expect(bareSkin({ known, label })).toBe(true)
    expect(bareArms([{ label: label.map((l) => (l === -1 ? 0 : l)) }], [W])).toEqual([false])
  })

  it('keeps the edge at the armhole and takes the rest off the arm', () => {
    const [seen, firm, now] = [known.slice(), known.slice(), label.slice()]
    withoutCuffs({ roll, known: seen, firm }, { label: now }, new Set([0]))
    expect(now[16 * W + 32]).toBe(0)
    expect(now[5 * W + 24]).toBe(0)
    expect(now[90 * W + 5]).toBe(-1)
    // what the photo does not show is not made up on a bare arm
    expect(now[16 * W + 45]).toBe(-1)
  })
})

describe('the edge over the seam between trunk and arm', () => {
  // a strip of quads, 16 long and 12 wide: rows 0 to 5 belong to the trunk, the others to the arm
  const [across, along] = [16, 12]
  const quads: number[] = []
  const at = (x: number, y: number) => y * (across + 1) + x
  for (let y = 0; y < along; y++) for (let x = 0; x < across; x++) quads.push(at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1))
  const triangles: number[] = []
  const partOf: number[] = []
  for (let q = 0; q < quads.length; q += 4) {
    const [a, b, c, d] = quads.slice(q, q + 4)
    triangles.push(a, b, c, a, c, d)
    const part = q / 4 < 6 * across ? TRUNK : ARM_R
    partOf.push(part, part)
  }
  const count = (across + 1) * (along + 1)
  const body = Float32Array.from(Array.from({ length: count }, (_, v) => [(v % (across + 1)) * 0.01, Math.floor(v / (across + 1)) * 0.01, 0]).flat())
  const shell = { count, quads: Uint32Array.from(quads), triangles: Uint32Array.from(triangles), partOf: Uint8Array.from(partOf) } as Shell
  // one cell for each point of the strip, on the roll that it belongs to
  const cornerOf = Array.from({ length: count }, (_, v) => triangles.indexOf(v))
  const rolls = Array.from({ length: 3 }, (_, part) => ({
    columns: across + 1,
    rows: along + 1,
    near: Int32Array.from({ length: count }, (_, i) => i),
    triangle: Int32Array.from(cornerOf, (k, v) => (part === TRUNK ? v < at(0, 7) : v >= at(0, 6)) ? Math.floor(k / 3) : -1),
    b1: Float32Array.from(cornerOf, (k) => (k % 3 === 1 ? 1 : 0)),
    b2: Float32Array.from(cornerOf, (k) => (k % 3 === 2 ? 1 : 0)),
  }))
  const corners = Float32Array.from(triangles.flatMap((v) => [(v % (across + 1)) + 0.5, Math.floor(v / (across + 1)) + 0.5]))
  const input = { shell, body, unrolled: { corners }, looks: rolls.map((roll) => ({ roll })) } as never
  /** Cloth up to column `edge` on both rolls. */
  const masks = (trunk: number, arm: number) => [trunk, arm, arm].map((edge) => ({ mask: Float32Array.from({ length: count }, (_, i) => Math.min(1, Math.max(0, 0.5 + (edge - (i % (across + 1))) / 6))) }))

  it('has no step where the two rolls disagree', () => {
    const found = armholes(input, masks(6, 10))!
    const edgeAt = (y: number) => {
      for (let x = 0; x < across; x++) {
        const [a, b] = [found.inside[at(x, y)], found.inside[at(x + 1, y)]]
        if (a >= 0.5 && b < 0.5) return x + (a - 0.5) / (a - b)
      }
      return -1
    }
    for (let y = 3; y < 9; y++) expect(Math.abs(edgeAt(y + 1) - edgeAt(y))).toBeLessThan(1.2)
    expect(edgeAt(1)).toBeLessThan(edgeAt(11))
  })

  it('leaves a strap that goes on over the seam as wide as the photo shows it', () => {
    // cloth between columns 6 and 10 on both rolls
    const strap = [0, 1, 2].map(() => ({ mask: Float32Array.from({ length: count }, (_, i) => Math.min(1, Math.max(0, 0.5 + (2 - Math.abs((i % (across + 1)) - 8)) / 6))) }))
    const looks = rolls.map((roll) => ({ roll, known: new Uint8Array(count).fill(1) }))
    const found = armholes({ ...(input as object), looks } as never, strap)!
    for (let y = 1; y < 12; y++) {
      let wide = 0
      for (let x = 0; x < across; x++) {
        const [a, b] = [found.inside[at(x, y)] - 0.5, found.inside[at(x + 1, y)] - 0.5]
        wide += a >= 0 && b >= 0 ? 1 : a >= 0 === b >= 0 ? 0 : Math.max(a, b) / Math.abs(a - b)
      }
      expect(wide).toBeGreaterThan(3.3)
      expect(wide).toBeLessThan(4.3)
    }
  })

  it('stays out of the way of a sleeve', () => {
    expect(armholes(input, masks(100, 100))).toBeNull()
  })
})

describe('a wide sleeve in front of a plain trunk', () => {
  const cells = W * H
  /** White cloth up to column 45, with a stain of the sleeve at its end and a badge amid it. */
  const read = (dots: boolean) => {
    const known = Uint8Array.from({ length: cells }, (_, i) => (i % W < 45 ? 1 : 0))
    const lab = new Float32Array(cells * 3)
    for (let i = 0; i < cells; i++) {
      const [c, r] = [i % W, Math.floor(i / W)]
      const odd = (c > 38 && r > 40 && r < 55) || (c > 32 && c < 40 && r > 70 && r < 78) || (dots && c % 5 < 2 && r % 5 < 2)
      lab.set(odd ? [50, 40, 30] : [92, 0, 2], i * 3)
    }
    const look = { roll: { columns: W, rows: H, triangle: new Int32Array(cells) } as Roll, known, firm: known.slice(), label: new Int8Array(cells), lab }
    withoutSleeveStains(look, Uint8Array.from({ length: cells }, (_, i) => (i % W > 30 ? 1 : 0)), new Set([0]))
    return known
  }

  it('leaves no stripes of the sleeve on it, but a badge stays', () => {
    const known = read(false)
    expect(known[48 * W + 42]).toBe(0)
    expect(known[74 * W + 36]).toBe(1)
    expect(known[20 * W + 42]).toBe(1)
  })

  it('leaves printed cloth alone', () => {
    expect(read(true)[48 * W + 42]).toBe(1)
  })
})
