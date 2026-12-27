import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { averageShape, BodyModel } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { plane, rgba } from '@/core/image'
import { readPack } from '@/core/pack'
import { projectPoints, type PhotoCamera } from '@/core/raster'
import type { ClothFit } from '@/fit/cloth'
import type { MeasuredSurface } from '@/fit/surface'
import { Patch, unpose } from '@/fit/patch'
import { FOOT_L, LEG_L, shellOf } from '@/fit/shell'
import { behindThings, closeHem, fitSkirt, hull, levelled, over, taut, unfolded, type SkirtFit } from '@/fit/skirt'
import type { Worn } from '@/fit/worn'

const SIZE = 256

describe('the line of a hem', () => {
  it('closes evenly around the side the photo does not show', () => {
    const found = Float32Array.from({ length: 100 }, (_, k) => (k > 25 && k < 75 ? 20 + (k - 50) * 0.04 : -1))
    // a hand hides it at one place
    found[40] = 3
    const hem = closeHem(found)
    hem.forEach((h, k) => expect(Math.abs(h - hem[(k + 1) % 100])).toBeLessThan(0.5))
    expect(Math.min(...hem)).toBeGreaterThan(18)
    expect(Math.max(...hem)).toBeLessThan(22)
  })
})

describe('a skirt', () => {
  let fit: SkirtFit
  let input: Parameters<typeof fitSkirt>[0]
  let crotch: number
  let before: { shell: ReturnType<typeof shellOf>; body: Float32Array }
  beforeAll(async () => {
    const read = async <T>(name: string) => readPack<T>(new Uint8Array(readFileSync(`public/assets/${name}.pack`)))
    const model = new BodyModel(await read<BodyPackData>('body'))
    const suit = await read<{ arrays: Record<string, ArrayLike<number>> }>('suit')
    const rest = model.shape(averageShape())
    // nobody moves: every bone only carries the body in front of the camera
    const matrices = new Float32Array(16 * 56)
    for (let b = 0; b < 56; b++) matrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.85, -3, 1], b * 16)
    const fine = new Patch(model, model.tights, 2)
    const posed = fine.pose(fine.points(rest), matrices)
    const smooth = unpose(posed, fine.bones, fine.weights, matrices)
    const shell = shellOf(fine, suit.arrays.suitPiece as Uint8Array, { uv: suit.arrays.suitUv as Float32Array, corners: suit.arrays.suitCorners as Uint32Array }, smooth)
    crotch = shell.crotch
    const camera: PhotoCamera = { width: SIZE, height: SIZE, focal: 380, cx: SIZE / 2, cy: SIZE / 2 }
    // the photo shows cloth down to 12 cm below the crotch
    const hem = crotch - 0.12
    const [, y] = projectPoints(camera, Float32Array.of(0, hem - 0.85, -2.9))
    const share = plane(SIZE, SIZE)
    share.data.forEach((_, i) => (share.data[i] = Math.floor(i / SIZE) < y ? 1 : 0))
    const mask = plane(SIZE, SIZE)
    mask.data.fill(1)
    const empty = () => plane(SIZE, SIZE)
    const view = { size: SIZE, crop: { cx: 128, cy: 128, half: 128 }, image: rgba(SIZE, SIZE), matte: mask, normals: { width: SIZE, height: SIZE, data: new Float32Array(SIZE * SIZE * 3) }, classes: { background: empty(), hair: empty(), bodySkin: empty(), faceSkin: empty(), clothes: share, other: empty() } } as unknown as Worn['view']
    const surface = { camera, depth: empty(), view, model: empty(), materials: new Uint8Array(SIZE * SIZE) } as unknown as MeasuredSurface
    const cloth: ClothFit = { patch: fine, body: posed, points: posed, surface, outline: [], within: [0, 0, view.size, view.size] }
    const worn: Worn = { view, mask, carried: new Uint8Array(SIZE * SIZE), limbs: new Uint8Array(SIZE * SIZE).fill(1) }
    before = { shell, body: smooth }
    input = { model, shell, cloth, body: smooth, outer: smooth, rest, matrices, worn, camera, share, hem }
    fit = fitSkirt(input)!
  }, 60000)

  it('is one closed tube with a single edge at the bottom', () => {
    expect(fit).not.toBeNull()
    const { triangles, partOf, count } = fit.shell
    expect(partOf.length).toBe(triangles.length / 3)
    const first = before.shell.count
    const edges = new Map<string, number>()
    for (let t = 0; t < partOf.length; t++) {
      const v = [0, 1, 2].map((k) => triangles[t * 3 + k])
      if (!v.some((i) => i >= first && fit.shell.pieces[t] === 5)) continue
      v.forEach((a, k) => {
        const b = v[(k + 1) % 3]
        const key = a < b ? `${a} ${b}` : `${b} ${a}`
        edges.set(key, (edges.get(key) ?? 0) + 1)
      })
    }
    expect(edges.size).toBeGreaterThan(1000)
    expect(count).toBeGreaterThan(first)
    const open = [...edges].filter(([, n]) => n === 1).map(([key]) => key.split(' ').map(Number))
    expect([...edges.values()].every((n) => n <= 2)).toBe(true)
    // every open edge lies at the hem or where the tube joins the trunk
    for (const [a, b] of open) {
      const y = (fit.outer[a * 3 + 1] + fit.outer[b * 3 + 1]) / 2
      expect(Math.min(Math.abs(y - (crotch - 0.12)), Math.abs(y - fit.from))).toBeLessThan(0.03)
    }
  })

  it('never cuts into the legs', () => {
    const { shell, body } = before
    const reach = hull(body, shell, 0.3, fit.from, 0, 0)
    for (let i = 0; i < fit.shell.count; i++) {
      const y = fit.outer[i * 3 + 1]
      const mine = fit.shell.triangles.indexOf(i)
      if (mine < 0 || fit.shell.pieces[(mine / 3) | 0] !== 5 || y > fit.from - 0.03) continue
      const [x, z] = [fit.outer[i * 3], fit.outer[i * 3 + 2]]
      expect(Math.hypot(x, z)).toBeGreaterThan(reach(Math.atan2(-x, -z), y) - 0.002)
    }
  })

  it('stays inside an open coat that hangs over it, at rest and in the pose of the photo', () => {
    const coat = fitSkirt({ ...input, level: true, under: fit })!
    for (const at of ['outer', 'points'] as const) {
      // in front of the camera the body stands 85 cm lower and 3 m away
      const [dy, dz] = at === 'outer' ? [0, 0] : [-0.85, -3]
      const flat = (points: Float32Array) => points.map((v, i) => (i % 3 === 1 ? v - dy : i % 3 === 2 ? v - dz : v))
      const reach = hull(flat(fit[at]), fit.shell, 0.3, fit.from, 0, 0)
      const own = flat(coat[at])
      for (let t = 0; t < coat.shell.pieces.length; t++) {
        if (coat.shell.pieces[t] !== 5) continue
        const i = coat.shell.triangles[t * 3] * 3
        if (own[i + 1] > fit.from - 0.03 || own[i + 1] < crotch - 0.1) continue
        expect(Math.hypot(own[i], own[i + 2])).toBeGreaterThan(reach(Math.atan2(-own[i], -own[i + 2]), own[i + 1]) + 0.002)
      }
    }
  })

  it('carries whole numbers of weight and texture corners inside its own piece', () => {
    const { bones, weights, uv, corners, pieces, partOf } = fit.shell
    for (let i = 0; i < fit.shell.count; i++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += weights[i * 4 + k]
      expect(sum).toBeCloseTo(1, 3)
    }
    expect(bones.every((b) => b < 56)).toBe(true)
    expect(partOf.every((p) => p <= FOOT_L + 2)).toBe(true)
    // no triangle spans the seam
    for (let t = 0; t < pieces.length; t++) {
      if (pieces[t] !== 5) continue
      const u = [0, 1, 2].map((k) => uv[corners[t * 3 + k] * 2])
      expect(Math.max(...u) - Math.min(...u)).toBeLessThan(0.08)
    }
  })
})

describe('a leg that is further forward than at rest', () => {
  it('lifts the skirt instead of coming through it', () => {
    // the thigh is a flat wall at z = 0 facing the camera (towards -z), and the middle of the cloth lies behind it
    const body = Float32Array.from([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0])
    const shell = { triangles: Uint32Array.from([0, 2, 1, 0, 3, 2]), partOf: Uint8Array.from([LEG_L, LEG_L]) }
    const [columns, rows] = [20, 12]
    const cloth = new Float32Array(columns * rows * 3)
    for (let r = 0; r < rows; r++) for (let k = 0; k < columns; k++) cloth.set([k * 0.008, r * 0.008, k > 6 && k < 12 ? 0.02 : -0.03], (r * columns + k) * 3)
    const out = over(cloth, shell, body, 0, columns)
    for (let i = 0; i < columns * rows; i++) expect(out[i * 3 + 2]).toBeLessThan(-0.004)
    expect(out[2]).toBeCloseTo(-0.03, 5)
  })
})

describe('a skirt in a step', () => {
  it('goes around both legs, with its columns in order, instead of through the middle of each', () => {
    // two upright legs of 7 cm radius, one before the other
    const ring = 24
    const levels = 41
    const centers = [[-0.06, 0.15], [0.06, -0.15]]
    const body: number[] = []
    const triangles: number[] = []
    for (const [x, z] of centers) {
      const first = body.length / 3
      for (let l = 0; l < levels; l++) for (let k = 0; k < ring; k++) body.push(x + 0.07 * Math.sin((k / ring) * 2 * Math.PI), l * 0.01, z + 0.07 * Math.cos((k / ring) * 2 * Math.PI))
      for (let l = 0; l < levels - 1; l++) for (let k = 0; k < ring; k++) triangles.push(first + l * ring + k, first + l * ring + ((k + 1) % ring), first + (l + 1) * ring + k)
    }
    const shell = { triangles: Uint32Array.from(triangles), partOf: new Uint8Array(triangles.length / 3).fill(LEG_L) }
    // the cloth hangs around the place between them, too narrow for either: it passes 3 cm from the middle of each. The last millimetres are the task of `over`
    const [columns, rows] = [120, 40]
    const cloth = new Float32Array(columns * rows * 3)
    for (let r = 0; r < rows; r++) for (let k = 0; k < columns; k++) cloth.set([-Math.sin((k / columns) * 2 * Math.PI) * 0.13, 0.395 - r * 0.01, -Math.cos((k / columns) * 2 * Math.PI) * 0.13], (r * columns + k) * 3)
    const out = taut(cloth, shell, Float32Array.from(body), 0, columns)
    let before = NaN
    for (let k = 0; k < columns; k++) {
      const o = (30 * columns + k) * 3
      for (const [x, z] of centers) expect(Math.hypot(out[o] - x, out[o + 2] - z)).toBeGreaterThan(0.066)
      const angle = Math.atan2(-out[o], -out[o + 2])
      if (k) expect(Math.sin(angle - before)).toBeGreaterThan(0)
      before = angle
    }
    // where it hangs from the hips it stays
    expect(out[0]).toBeCloseTo(cloth[0], 2)
  })
})

describe('the hem of a coat', () => {
  it('is as low where something hides it as elsewhere', () => {
    const hem = levelled(Float32Array.from({ length: 60 }, (_, k) => (k < 12 ? 6 : k < 30 ? -1 : 22 + (k % 2))))
    expect(hem[5]).toBe(-1)
    expect(hem[40]).toBe(22)
    expect(Math.min(...closeHem(hem))).toBeGreaterThan(20)
  })
})

describe('the hem of a skirt beside a bag', () => {
  it('is not where the cloth folds in between the legs, while a wide part may well be shorter', () => {
    const hem = (short: number) => unfolded(Float32Array.from({ length: 80 }, (_, k) => (k >= 20 && k < 20 + short ? 25 : 40)))
    expect(hem(7)[23]).toBe(-1)
    expect(hem(7)[19]).toBe(40)
    expect(hem(30)[35]).toBe(25)
  })
  it('is not where the cloth ends at its side, but may be cut at a slant elsewhere', () => {
    const found = Float32Array.from({ length: 40 }, (_, k) => (k < 10 ? 20 : k < 20 ? 38 : 40))
    expect(levelled(found, Uint8Array.from(found, (_, k) => (k < 10 ? 1 : 0)))[4]).toBe(-1)
    expect([...levelled(found, new Uint8Array(40))]).toEqual([...found])
  })
})

describe('the outline behind a bag', () => {
  it('goes on as what lies closest beside the bag', () => {
    const size = 30
    // somebody up to column 10, a bag from there to 20, the street beyond it
    const mask = { width: size, height: size, data: Float32Array.from({ length: size * size }, (_, i) => (i % size < 10 ? 1 : 0)) }
    const { data } = behindThings(mask, Uint8Array.from(mask.data, (_, i) => (i % size >= 10 && i % size < 20 ? 1 : 0)))
    expect([5, 11, 13, 17, 25].map((x) => data[15 * size + x])).toEqual([1, 1, 1, 0, 0])
  })
})
