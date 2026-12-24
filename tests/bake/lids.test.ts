import { expect, it } from 'vitest'
import { aroundEyes, shadowsBeside } from '@/bake/lids'
import type { SeenSkin, SkinMap } from '@/bake/seen'
import { USUAL } from '@/bake/shadows'
import { SKIN_VERTS } from '@/body/BodyModel'
import { rgba } from '@/core/image'
import { loadBody } from '../render/setup'

const SIZE = 64
/** Two pieces of skin beside each other, half of the map each. */
const xy = Float32Array.from([0, 0, 32, 0, 32, SIZE, 0, SIZE, 32, 0, SIZE, 0, SIZE, SIZE, 32, SIZE])
const tris = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]
const map = { surface: { tris, pointTris: tris }, xy, size: SIZE } as unknown as SkinMap
const beside = Float32Array.from([1, 1, 1, 1, -1, -1, -1, -1])
const byte = (share: number) => Math.round(USUAL * Math.sqrt(share))

function seen(share: (x: number, y: number) => number, drawn: (x: number, y: number) => boolean = () => false): SeenSkin {
  const color = rgba(SIZE, SIZE)
  color.data.fill(255)
  const [shadow, hair] = [new Uint8Array(SIZE * SIZE * 3), new Uint8Array(SIZE * SIZE)]
  for (let i = 0; i < hair.length; i++) {
    shadow[i * 3] = byte(share(i % SIZE, Math.floor(i / SIZE)))
    hair[i] = drawn(i % SIZE, Math.floor(i / SIZE)) ? 255 : 0
  }
  return { color, shadow, drawn: hair } as unknown as SeenSkin
}

it('measures the shadows on each side for itself', () => {
  // a fifth of the left side lies in a deep shadow, the right one has none
  const [left, right] = shadowsBeside(map, seen((x, y) => (x < 32 && y < 13 ? 0.25 : 1)), beside)
  expect(left).toBeCloseTo(0.25, 1)
  expect(right).toBeCloseTo(1, 1)
})

it('takes neither hair nor a few dark spots for the shadows', () => {
  const hair = (x: number, y: number) => x > 40 && y < 30
  const [left, right] = shadowsBeside(map, seen((x, y) => (hair(x, y) || (x < 5 && y < 5) ? 0.1 : 0.9), hair), beside)
  expect(left).toBeCloseTo(0.9, 1)
  expect(right).toBeCloseTo(0.9, 1)
})

it('looks at both halves of the face alike', async () => {
  const model = await loadBody()
  const { near, beside } = aroundEyes(model)
  let [left, right, lids] = [0, 0, 0]
  for (let v = 0; v < SKIN_VERTS; v++) {
    if (beside[v] > 0) left++
    if (beside[v] < 0) right++
    if (near[v] > 0.5) lids++
    expect(near[v] * Math.abs(beside[v])).toBe(0)
    expect(near[model.mirror[v]]).toBeCloseTo(near[v], 1)
  }
  expect(left).toBeGreaterThan(100)
  expect(Math.abs(left - right)).toBeLessThan(left * 0.05)
  expect(lids).toBeGreaterThan(60)
})
