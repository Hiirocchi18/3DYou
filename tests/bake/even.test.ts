import { describe, expect, it } from 'vitest'
import { evenOut } from '@/bake/even'
import type { Lids } from '@/bake/lids'
import type { SkinMap } from '@/bake/seen'
import { USUAL, WHITE } from '@/bake/shadows'
import { linear, toByte } from '@/bake/texels'
import { rgba, type Rgba } from '@/core/image'

const SIZE = 128
/** A flat piece of skin of 64 mm, half a millimetre to a texel. */
const surface = { tris: [0, 1, 2, 0, 2, 3], pointTris: [0, 1, 2, 0, 2, 3], pointCount: 4 }
const xy = Float32Array.from([0, 0, SIZE, 0, SIZE, SIZE, 0, SIZE])
const points = Float32Array.from([0, 0, 0, 0.064, 0, 0, 0.064, 0.064, 0, 0, 0.064, 0])
const BASE = [0.45, 0.24, 0.16]
const TONE = [0.55, 0.32, 0.23]

const fill = (at: (x: number, y: number) => number[]): Rgba => {
  const out = rgba(SIZE, SIZE)
  for (let i = 0; i < SIZE * SIZE; i++) {
    at(i % SIZE, Math.floor(i / SIZE)).forEach((v, c) => (out.data[i * 4 + c] = toByte(v)))
    out.data[i * 4 + 3] = 255
  }
  return out
}

function run(at: (x: number, y: number) => number[], change: (part: 'drawn' | 'plain', x: number, y: number) => number = (part) => (part === 'plain' ? 255 : 0), lids?: Lids, light: (x: number, y: number) => number = () => 1) {
  const color = fill(at)
  const part = (name: 'drawn' | 'plain') => Uint8Array.from({ length: SIZE * SIZE }, (_, i) => change(name, i % SIZE, Math.floor(i / SIZE)))
  const shadow = new Uint8Array(SIZE * SIZE * 3).fill(WHITE)
  for (let i = 0; i < SIZE * SIZE; i++) shadow[i * 3] = USUAL * Math.sqrt(light(i % SIZE, Math.floor(i / SIZE)))
  const map = { surface, xy, size: SIZE, base: fill(() => BASE) } as unknown as SkinMap
  evenOut(map, { color, shadow, plain: part('plain'), drawn: part('drawn'), lipped: new Uint8Array(SIZE * SIZE), lips: null }, { points, lids, head: new Float32Array(4).fill(1), beard: new Float32Array(4) })
  /** Logs against the tone of the skin at a place. */
  return (x: number, y: number) => TONE.map((v, c) => Math.log(linear[color.data[(y * SIZE + x) * 4 + c]] / v))
}
const dark = (k: number) => TONE.map((v) => v * k)

it('leaves the shadow of a nose to the light, without a trace of its edge', () => {
  const at = run((x) => (x > 80 ? dark(0.25) : TONE), (part, x) => (part === 'plain' && x <= 80 ? 255 : 0))
  for (const x of [84, 90, 110]) expect(at(x, 64)[1]).toBeGreaterThan(-0.3)
  expect(at(20, 64)[1]).toBeCloseTo(0, 1)
})

it('keeps moles, and hair as dark as it is', () => {
  const mole = [0.13, 0.055, 0.03]
  const at = run((x, y) => (Math.hypot(x - 40, y - 40) < 4 ? mole : x > 90 ? dark(0.1) : TONE), (part, x) => (part === 'drawn' ? (x > 90 ? 255 : 0) : x > 86 ? 0 : 255))
  expect(at(40, 40)[1]).toBeLessThan(-1.3)
  expect(at(52, 40)[1]).toBeCloseTo(0, 1)
  expect(at(110, 64)[1]).toBeLessThan(-1.9)
})

it('takes nothing for a mole that the photo does not show', () => {
  // at the edge of a hard shadow the light was not told rightly, and the skin seems dark in spots
  const spot = (x: number, y: number) => Math.hypot(x - 40, y - 40) < 4
  const at = run((x, y) => (spot(x, y) ? dark(0.45) : TONE), undefined, undefined, (x, y) => (spot(x, y) ? 1 / 0.45 : 1))
  expect(at(40, 40)[1]).toBeGreaterThan(-0.25)
})

it('takes colours from skin that no skin has', () => {
  const green = [TONE[0] * 0.8, TONE[1] * 1.15, TONE[2] * 0.8]
  const [r, g] = run((x, y) => (x > 40 && x < 90 && y > 40 && y < 90 ? green : TONE), (part, x, y) => (part === 'plain' && !(x > 36 && x < 94 && y > 36 && y < 94) ? 255 : 0))(64, 64)
  expect(g - r).toBeGreaterThan(0)
  expect(g - r).toBeLessThan(0.16)
})

const browAt = (x: number, y: number) => x > 44 && x < 84 && y > 58 && y < 68
const plainSkin = (part: 'drawn' | 'plain', x: number, y: number) => (part === 'drawn' ? (browAt(x, y) ? 255 : 0) : browAt(x, y) ? 0 : 255)

it('judges a brow by the skin beside it, not by the usual light', () => {
  // the usual light is only on the left, and twice as much of it on brow and forehead
  const at = run((x, y) => (x < 20 ? TONE : dark(browAt(x, y) ? 0.6 : 1.9)), (part, x, y) => (part === 'plain' ? (x < 20 ? 255 : 0) : plainSkin(part, x, y)))
  expect(at(64, 63)[1]).toBeLessThan(-0.9)
  expect(at(64, 40)[1]).toBeLessThan(0.25)
})

it('lets hair be red, but never bluer than grey', () => {
  const red = run((x, y) => (browAt(x, y) ? [0.16, 0.035, 0.02] : TONE), plainSkin)(64, 63)
  expect(red[0] - red[2]).toBeGreaterThan(0.9)
  const blue = run((x, y) => (browAt(x, y) ? [0.02, 0.026, 0.05] : TONE), plainSkin)(64, 63)
  const [r, , b] = blue.map((v, c) => Math.exp(v) * TONE[c])
  expect(b).toBeLessThan(r * 1.02)
})

it('takes light spots from calm skin', () => {
  const at = run((x, y) => (Math.hypot(x - 64, y - 64) < 4 ? dark(1.25) : TONE), (part) => (part === 'plain' ? 255 : 0))
  expect(at(64, 64)[1]).toBeLessThan(0.08)
})

describe('lids', () => {
  const twin = Int32Array.from({ length: SIZE * SIZE }, (_, i) => Math.floor(i / SIZE) * SIZE + SIZE - 1 - (i % SIZE))
  const lids = (open: number, soft = 0) => ({ near: new Float32Array(4).fill(1), open: new Float32Array(4).fill(open), soft, twin })
  const painted = (from: number, to: number) => (x: number, y: number) => y > 50 && y < 74 && x > from && x < to
  const [left, right] = [painted(20, 44), painted(SIZE - 45, SIZE - 21)]
  const violet = [TONE[0] * 0.22, TONE[1] * 0.16, TONE[2] * 0.26]
  const calm = (of: (x: number, y: number) => boolean) => (part: 'drawn' | 'plain', x: number, y: number) => (part === 'plain' && !of(x, y) ? 255 : 0)

  it('keep make-up that both of them have', () => {
    const both = (x: number, y: number) => left(x, y) || right(x, y)
    const at = run((x, y) => (both(x, y) ? violet : TONE), calm(both), lids(1))
    for (const x of [32, SIZE - 33]) {
      expect(at(x, 62)[1]).toBeLessThan(-1.1)
      // still more violet than the skin
      expect(at(x, 62)[2]).toBeGreaterThan(at(x, 62)[1] + 0.15)
    }
    expect(at(64, 20)[1]).toBeCloseTo(0, 1)
  })

  it('are nearly black where light from everywhere shows them so', () => {
    const both = (x: number, y: number) => left(x, y) || right(x, y)
    const [hard, soft] = [0, 1].map((k) => run((x, y) => (both(x, y) ? dark(0.05) : TONE), calm(both), lids(1, k))(32, 62)[1])
    expect(hard).toBeGreaterThan(-1.7)
    expect(soft).toBeLessThan(-2.2)
  })

  it('leave to the light what only one of them has, and what the brow explains', () => {
    const at = run((x, y) => (left(x, y) ? dark(0.2) : TONE), calm(left), lids(1))
    expect(at(32, 62)[1]).toBeGreaterThan(-0.3)
    const both = (x: number, y: number) => left(x, y) || right(x, y)
    const shaded = run((x, y) => (both(x, y) ? dark(0.35) : TONE), calm(both), lids(0.35))
    expect(shaded(32, 62)[1]).toBeGreaterThan(-0.3)
  })
})
