import { describe, expect, it } from 'vitest'
import { bakeGlasses, cutOut } from '@/bake/glasses'
import { linearToSrgb } from '@/core/image'
import { traceGlasses, type Glasses } from '@/fit/glasses'
import { packScan, unpackScan } from '@/project/scan'
import type { ScanGarment } from '@/avatar/types'
import type { Form } from '@/wardrobe/form'
import type { ScanShape } from '@/wardrobe/scan'
import { fitScan } from '@/wardrobe/eyewear'
import { BRIDGE, EARS, MM, wearing } from '../fit/spectacles'
import { madeUpScan } from '../project/setup'

const lamp = (_: ArrayLike<number>, out: number[]) => void out.fill(1)
/** Glasses only ask where the skin is. */
const wear = (garment: ScanGarment, base: Float32Array) => fitScan(garment as unknown as ScanShape, { base } as Form)

async function baked(options: Parameters<typeof wearing>[0]) {
  const scene = await wearing(options)
  const { sight, towards, shown, color, dark } = scene.input
  const glasses = traceGlasses(scene.input) as Glasses
  return { ...scene, glasses, garment: bakeGlasses({ glasses, rest: scene.rest, bridge: BRIDGE, ears: EARS, sight, towards, shown, color, lamp, dark }) }
}

describe('shapes cut out of a sheet', () => {
  it('have corners exactly on the edge, no gaps and one orientation', () => {
    const field = (x: number, y: number) => Math.min(9 - Math.hypot(x - 12, y - 12), Math.hypot(x - 12, y - 12) - 4)
    const { at, edge, indices } = cutOut(field, 24, 24)
    let area = 0
    const sides = new Map<string, number>()
    for (let k = 0; k < indices.length; k += 3) {
      const [a, b, c] = [indices[k], indices[k + 1], indices[k + 2]]
      const size = ((at[b * 2] - at[a * 2]) * (at[c * 2 + 1] - at[a * 2 + 1]) - (at[c * 2] - at[a * 2]) * (at[b * 2 + 1] - at[a * 2 + 1])) / 2
      expect(size).toBeGreaterThanOrEqual(-1e-9)
      area += size
      for (const [p, q] of [[a, b], [b, c], [c, a]]) sides.set(`${Math.min(p, q)} ${Math.max(p, q)}`, (sides.get(`${Math.min(p, q)} ${Math.max(p, q)}`) ?? 0) + 1)
    }
    expect(area).toBeGreaterThan(Math.PI * (81 - 16) * 0.97)
    expect(area).toBeLessThan(Math.PI * (81 - 16) * 1.01)
    // every side belongs to two triangles, except for those along the edge
    for (const [side, count] of sides) if (count === 1) for (const v of side.split(' ').map(Number)) expect(edge[v]).toBeTruthy()
    for (let v = 0; v < edge.length; v++) if (edge[v]) expect(Math.abs(field(at[v * 2], at[v * 2 + 1]))).toBeLessThan(0.12)
  })
})

describe('glasses to wear', () => {
  it('have a sound mesh whose lenses come last', async () => {
    const { garment } = await baked({ aside: 0.6 })
    const { indices, bindIds, bindWeights, offsets, uvs, glass, maps } = garment
    const count = offsets.length / 3
    expect(garment.slot).toBe('glasses')
    expect(indices.every((v) => v < count)).toBe(true)
    expect(glass!.from % 3).toBe(0)
    expect(glass!.from).toBeGreaterThan(0)
    expect(glass!.from).toBeLessThan(indices.length)
    expect(glass!.normals.length).toBe(offsets.length)
    for (let v = 0; v < count; v++) {
      expect(Math.hypot(...glass!.normals.subarray(v * 3, v * 3 + 3))).toBeCloseTo(1, 3)
      expect(bindWeights[v * 3] + bindWeights[v * 3 + 1] + bindWeights[v * 3 + 2]).toBeCloseTo(1, 5)
    }
    expect(uvs.every((x) => x >= 0 && x <= 1)).toBe(true)
    expect(bindIds.every((v) => v < 13380)).toBe(true)
    expect(maps.seen!.width).toBe(maps.color.width)
  })

  it('face outwards: the triangles agree with their normals', async () => {
    const { garment, rest } = await baked({ aside: 0 })
    const fitted = wear(garment, rest)
    for (const { id, mesh } of fitted.parts) {
      const { positions: p, normals: n, indices } = mesh
      let [right, wrong] = [0, 0]
      for (let k = 0; k < indices.length; k += 3) {
        const [a, b, c] = [indices[k] * 3, indices[k + 1] * 3, indices[k + 2] * 3]
        const [ux, uy, uz, vx, vy, vz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2], p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
        const flat = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
        const size = Math.hypot(...flat)
        if (size < 1e-9) continue
        const agree = [0, 1, 2].reduce((sum, i) => sum + flat[i] * (n[a + i] + n[b + i] + n[c + i]), 0) / size
        if (agree > 0) right += size
        else wrong += size
      }
      expect(wrong / right, id).toBeLessThan(0.02)
    }
  })

  it('sit on the head they were traced on, and follow another one', async () => {
    const { garment, rest, glasses, input } = await baked({ aside: 0 })
    const own = wear(garment, rest)
    const front = own.parts[0].mesh.positions
    let [left, right, before] = [-1, 1, -1]
    for (let v = 0; v < front.length; v += 3) {
      if (front[v + 2] < glasses.front.origin[2] + 10 * MM) continue
      left = Math.max(left, front[v])
      right = Math.min(right, front[v])
      before = Math.max(before, front[v + 2])
    }
    expect(left - right).toBeGreaterThan(125 * MM)
    expect(left - right).toBeLessThan(150 * MM)
    expect(before).toBeLessThan(input.eyes.l[2] + 45 * MM)
    const other = rest.map((x, i) => x * 1.1 + (i % 3 === 1 ? 0.02 : 0))
    const moved = wear(garment, other)
    const nose = [0, 1, 2].map((c) => other[BRIDGE * 3 + c] - rest[BRIDGE * 3 + c])
    // the front moves with the nose and keeps its size
    const v = front.findIndex((_, i) => i % 3 === 2 && front[i] > glasses.front.origin[2] + 25 * MM) - 2
    for (let c = 0; c < 3; c++) expect(Math.abs(moved.parts[0].mesh.positions[v + c] - front[v + c] - nose[c])).toBeLessThan(2 * MM)
  })

  it('have the colours of the photo, and those of dark lenses without what they mirror', async () => {
    const { garment } = await baked({ aside: 0 })
    const { color } = garment.maps
    const { width, height, data } = color
    const at = (u: number, v: number) => Array.from(data.subarray((Math.round(v * height) * width + Math.round(u * width)) * 4, (Math.round(v * height) * width + Math.round(u * width)) * 4 + 3))
    const lens = at(0.25, 0.3)
    expect(Math.max(...lens)).toBeLessThan(255 * linearToSrgb(0.03))
    expect(garment.glass!.opacity).toBeGreaterThan(0.5)
    const clear = (await baked({ aside: 0, dark: false })).garment
    expect(clear.glass!.opacity).toBeLessThan(0.2)
  })

  it('have dark lenses that get lighter towards the cheek when the photo shows it, and never towards the sky', async () => {
    for (const tint of ['graded', 'sky'] as const) {
      const { garment, glasses } = await baked({ aside: 0, tint })
      const { width, data } = garment.maps.color
      // brightness of the middle column of a lens, from the top to the bottom
      const column = Math.round(0.25 * width)
      const rows = Math.round((glasses.high - glasses.low) / (2 * glasses.half + 0.002) * width)
      const level = Array.from({ length: rows }, (_, y) => data[(y * width + column) * 4])
      const [top, bottom] = [level[Math.round(0.3 * rows)], level[Math.round(0.8 * rows)]]
      if (tint === 'graded') {
        expect(top).toBeLessThan(255 * linearToSrgb(0.035))
        expect(bottom).toBeGreaterThan(255 * linearToSrgb(0.12))
      } else expect(top).toBeLessThanOrEqual(bottom)
    }
  })

  it('can be stored and opened again', async () => {
    const { garment } = await baked({ aside: 0 })
    const back = (await unpackScan(await packScan({ ...madeUpScan(), garments: [garment] }))).garments[0]
    expect(back.glass!.from).toBe(garment.glass!.from)
    expect(back.glass!.opacity).toBeCloseTo(garment.glass!.opacity)
    expect(Array.from(back.glass!.normals.slice(0, 30))).toEqual(Array.from(garment.glass!.normals.slice(0, 30)))
    expect(back.maps.seen!.width).toBe(garment.maps.seen!.width)
    expect(Array.from(back.indices)).toEqual(Array.from(garment.indices))
  })
})
