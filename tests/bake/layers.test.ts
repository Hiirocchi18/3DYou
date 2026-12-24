import { describe, expect, it } from 'vitest'
import { layOver } from '@/bake/layers'
import { edgesOf } from '@/fit/edges'

const SIZE = 64
const GRID = 9

/** A flat piece of skin of 16 cm, one point every 2 cm, that fills its map. */
function sheet() {
  const points: number[] = []
  const quads: number[] = []
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) points.push(x * 0.02, y * 0.02, 0)
  for (let y = 0; y + 1 < GRID; y++) for (let x = 0; x + 1 < GRID; x++) quads.push(y * GRID + x, y * GRID + x + 1, (y + 1) * GRID + x + 1, (y + 1) * GRID + x)
  const tris: number[] = []
  for (let q = 0; q < quads.length; q += 4) tris.push(quads[q], quads[q + 1], quads[q + 2], quads[q], quads[q + 2], quads[q + 3])
  const xy = Float32Array.from({ length: GRID * GRID * 2 }, (_, i) => (points[(i >> 1) * 3 + (i % 2)] / 0.16) * SIZE)
  return { net: edgesOf(quads, points), map: { surface: { tris, pointTris: tris, pointCount: GRID * GRID }, xy, size: SIZE } as unknown as Parameters<typeof layOver>[0], triangles: tris.length / 3 }
}

type Layer = Parameters<typeof layOver>[1]
function layer(colour: (x: number, y: number) => [number, number, number, number], coarse: number, triangles: number): Layer {
  const color = { width: SIZE, height: SIZE, data: new Uint8ClampedArray(SIZE * SIZE * 4) }
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) color.data.set(colour(x, y), (y * SIZE + x) * 4)
  const bytes = () => new Uint8Array(SIZE * SIZE)
  return {
    color, relief: { width: SIZE, height: SIZE, data: new Uint8ClampedArray(SIZE * SIZE * 4).fill(128) }, plain: bytes(), drawn: bytes(), lipped: bytes(), cover: bytes(),
    coarseness: new Float32Array(triangles).fill(coarse), shown: { trust: new Float32Array(SIZE * SIZE).fill(1) },
  } as unknown as Layer
}
const mean = ({ color: { data } }: Layer, c: number) => {
  let sum = 0
  for (let i = c; i < data.length; i += 4) sum += data[i]
  return sum / (SIZE * SIZE)
}
/** How much neighbouring texels differ. */
const detail = ({ color: { data } }: Layer) => {
  let sum = 0
  for (let y = 8; y < SIZE - 8; y++) for (let x = 8; x < SIZE - 8; x++) sum += Math.abs(data[(y * SIZE + x) * 4] - data[(y * SIZE + x + 1) * 4])
  return sum / (SIZE - 16) ** 2
}

describe('a close-up over the first photo', () => {
  it('brings its detail, and leaves the tone to the first', () => {
    const { net, map, triangles } = sheet()
    const under = layer(() => [180, 130, 110, 255], 4, triangles)
    // much lighter and yellower, with pores
    const over = layer((x, y) => ((x + y) % 2 ? [226, 180, 130, 255] : [214, 168, 118, 255]), 1, triangles)
    layOver(map, under, over, { net, share: new Float32Array(GRID * GRID).fill(1), usual: [0, 0, 0] })
    expect(detail(under)).toBeGreaterThan(6)
    expect(mean(under, 0)).toBeCloseTo(180, -1)
    expect(mean(under, 1)).toBeCloseTo(130, -1)
    expect(Math.abs(mean(under, 2) - 110)).toBeLessThan(6)
    // the light of the first photo knows nothing of the pores
    expect(Math.max(...under.shown.trust)).toBeLessThan(0.05)
  })

  it('changes nothing where it is not sharper, or has no share', () => {
    const { net, map, triangles } = sheet()
    for (const [coarse, share] of [[5, 1], [1, 0]]) {
      const under = layer(() => [180, 130, 110, 255], 4, triangles)
      const before = under.color.data.slice()
      layOver(map, under, layer((x) => [x % 2 ? 250 : 90, 90, 90, 255], coarse, triangles), { net, share: new Float32Array(GRID * GRID).fill(share), usual: [0, 0, 0] })
      expect(under.color.data).toEqual(before)
    }
  })

  it('alone shows a place in the usual tone', () => {
    const { net, map, triangles } = sheet()
    const under = layer(() => [0, 0, 0, 0], 4, triangles)
    layOver(map, under, layer(() => [200, 150, 120, 255], 1, triangles), { net, share: new Float32Array(GRID * GRID).fill(1), usual: [-0.4, -0.4, -0.4] })
    // darker by a third, in linear light
    expect(mean(under, 0)).toBeGreaterThan(155)
    expect(mean(under, 0)).toBeLessThan(180)
    expect(under.color.data[(32 * SIZE + 32) * 4 + 3]).toBeGreaterThan(250)
  })
})
