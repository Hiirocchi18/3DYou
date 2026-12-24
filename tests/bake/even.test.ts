import { expect, it } from 'vitest'
import { evenOut } from '@/bake/even'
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

function run(at: (x: number, y: number) => number[], change: (part: 'drawn' | 'plain', x: number, y: number) => number = (part) => (part === 'plain' ? 255 : 0)) {
  const color = fill(at)
  const part = (name: 'drawn' | 'plain') => Uint8Array.from({ length: SIZE * SIZE }, (_, i) => change(name, i % SIZE, Math.floor(i / SIZE)))
  const shadow = new Uint8Array(SIZE * SIZE * 3).fill(WHITE)
  for (let i = 0; i < shadow.length; i += 3) shadow[i] = USUAL
  const map = { surface, xy, size: SIZE, base: fill(() => BASE) } as unknown as SkinMap
  evenOut(map, { color, shadow, plain: part('plain'), drawn: part('drawn'), lipped: new Uint8Array(SIZE * SIZE), lips: null }, { points, head: new Float32Array(4).fill(1), beard: new Float32Array(4) })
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
