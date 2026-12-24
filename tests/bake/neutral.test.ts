import { expect, it } from 'vitest'
import { neutralFace } from '@/bake/neutral'
import { LIPS, NOSTRILS } from '@/bake/rings'
import { linear, toByte } from '@/bake/texels'
import type { BodyModel } from '@/body/BodyModel'
import type { RenderSurface } from '@/body/surface'
import { rgba } from '@/core/image'
import { OPENINGS } from '@/fit/skin'

const SIZE = 512
const TONE = [0.5, 0.28, 0.2]
/** Middle and radii of the painted parts on the map, in texels. */
const PARTS = [
  { ring: LIPS, x: 256, y: 380, r: 40 },
  { ring: OPENINGS[0], x: 160, y: 200, r: 24 },
  { ring: OPENINGS[1], x: 352, y: 200, r: 24 },
  { ring: NOSTRILS[0], x: 236, y: 300, r: 9 },
  { ring: NOSTRILS[1], x: 276, y: 300, r: 9 },
]

it('evens out the painted face, and keeps lips, nostrils and the inside of the lids', () => {
  const uvs = new Float32Array(480 * 2)
  for (const { ring, x, y, r } of PARTS) ring.forEach((id, i) => uvs.set([(x + r * Math.cos((i / ring.length) * 2 * Math.PI)) / SIZE, 1 - (y + r * Math.sin((i / ring.length) * 2 * Math.PI)) / SIZE], id * 2))
  const all = Uint32Array.from({ length: 480 }, (_, i) => i)
  const faceIds = new Uint16Array(478 * 3)
  const faceWeights = new Float32Array(478 * 3)
  for (let i = 0; i < 478; i++) [faceIds[i * 3], faceWeights[i * 3]] = [i, 1]
  const model = { quads: all, uvQuads: all, uvs, faceIds, faceWeights } as unknown as BodyModel
  const surface = { uvs: [0, 0, 1, 0, 1, 1, 0, 1], tris: [0, 1, 2, 0, 2, 3], pointTris: [0, 1, 2, 0, 2, 3] } as unknown as RenderSurface

  const base = rgba(SIZE, SIZE)
  const paint = (x: number, y: number) => {
    // a dark corner and a glint on the lips
    if (Math.hypot(x - 238, y - 380) < 6) return [0.05, 0.02, 0.02]
    if (Math.hypot(x - 270, y - 380) < 2) return [0.6, 0.5, 0.5]
    const part = PARTS.find((p) => Math.hypot(x - p.x, y - p.y) < p.r * 0.8)
    if (part) return [0.2, 0.05, 0.05]
    // painted shade around the eyes, and light on the forehead
    if (PARTS.slice(1, 3).some((p) => Math.hypot(x - p.x, y - p.y) < 60)) return TONE.map((v) => v * 0.4)
    return y < 90 ? TONE.map((v) => v * 1.5) : TONE
  }
  for (let i = 0; i < SIZE * SIZE; i++) base.data.set([...paint(i % SIZE, Math.floor(i / SIZE)).map(toByte), 255], i * 4)

  const found = neutralFace(base, model, surface, Float32Array.from([1, 1, 1, 1]))
  const even = found.map
  const level = (x: number, y: number) => Math.log(linear[even.data[(y * SIZE + x) * 4 + 1]] / TONE[1])
  expect(Math.abs(level(160, 245))).toBeLessThan(0.12)
  expect(Math.abs(level(256, 30))).toBeLessThan(0.12)
  for (const { x, y } of PARTS) expect(level(x, y)).toBeLessThan(-1.4)
  // lips have one colour, which is told, together with where they are
  const { lips, lipTone } = found
  expect(Math.exp(lipTone[0])).toBeCloseTo(0.2, 1)
  expect(lips[380 * SIZE + 256]).toBe(255)
  expect(lips[380 * SIZE + 320]).toBe(0)
  for (const x of [238, 270]) expect(Math.abs(level(x, 380) - level(256, 380))).toBeLessThan(0.15)
  // the map itself is not changed, and asking again costs nothing
  expect(linear[base.data[(245 * SIZE + 160) * 4 + 1]] / TONE[1]).toBeCloseTo(0.4, 1)
  expect(neutralFace(base, model, surface, Float32Array.from([1, 1, 1, 1]))).toBe(found)
})
