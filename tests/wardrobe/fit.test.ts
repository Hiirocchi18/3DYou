import { beforeAll, describe, expect, it } from 'vitest'
import { wear, type OutfitItem } from '@/avatar/spec'
import type { FittedGarment } from '@/avatar/types'
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { triangulate } from '@/core/mesh'
import { fitGarment, fitOutfit, followBody, WARDROBE } from '@/wardrobe'
import { FABRICS } from '@/wardrobe/fabrics'
import { isCloth } from '@/wardrobe/cloth-mesh'
import { Form, formPlan } from '@/wardrobe/form'
import { hiddenSkin, press, shelter } from '@/wardrobe/layers'
import { RECIPE } from '@/wardrobe/recipes'
import { photoSample } from '@/wardrobe/sample'
import { touch, weldVertices } from '@/wardrobe/tailor'
import { packsFromDisk } from './packs'
import { BODIES, loadBody } from './setup'

let model: BodyModel
const shapes = new Map<string, Float32Array>()
beforeAll(async () => {
  packsFromDisk()
  model = await loadBody()
  for (const [name, shape] of Object.entries(BODIES)) shapes.set(name, model.shape(shape))
})

/** Share of vertices more than 2 mm inside the body, and the deepest one in millimetres. */
function depth(garment: FittedGarment, form: Form): { share: number; deepest: number } {
  let [bad, count, deepest] = [0, 0, 0]
  for (const { mesh } of garment.parts) {
    const { gap } = touch(mesh.positions, form.restTree)
    for (const g of gap) {
      count++
      if (g < -0.002) bad++
      deepest = Math.min(deepest, g)
    }
  }
  return { share: bad / count, deepest: deepest * 1000 }
}

/** Share of the chest or hips with no cloth in front of it at any distance that makes sense for clothes. */
function bare(garment: FittedGarment, form: Form, top: boolean): number {
  const { joints } = form.rig
  const middle = joints.spine_03[1]
  const [low, high, wide] = top ? [middle, middle + 0.1, 0.13] : [joints.thigh_l[1] - 0.06, joints.thigh_l[1], 0.2]
  const covered = new Uint8Array(garment.hides.length)
  for (const { mesh } of garment.parts) hiddenSkin(form, [mesh], 0.2, 0).forEach((v, i) => (covered[i] |= v))
  let [open, all] = [0, 0]
  for (let v = 0; v < covered.length; v++) {
    const [x, y] = [form.base[v * 3], form.base[v * 3 + 1]]
    if (y < low || y > high || Math.abs(x) > wide) continue
    all++
    if (!covered[v]) open++
  }
  return open / all
}

/** Hidden skin has to stay out of sight from slanted views too: rays leaving it sideways must meet the cloth. */
function holes(garment: FittedGarment, form: Form): number {
  const trees = garment.parts.map((p) => ({ p: p.mesh.positions, t: p.mesh.indices }))
  const points: number[] = []
  const slants: number[] = []
  for (let v = 0; v < garment.hides.length; v += 23) {
    if (!garment.hides[v]) continue
    const u = form.plan.under[v] * 3
    const n = [form.restNormals[u], form.restNormals[u + 1], form.restNormals[u + 2]]
    for (const [dx, dy] of [[0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]]) {
      points.push(form.base[v * 3], form.base[v * 3 + 1], form.base[v * 3 + 2])
      const d = [n[0] + dx * n[2], n[1] + dy, n[2] - dx * n[0]]
      const l = Math.hypot(...d)
      slants.push(...d.map((x) => x / l))
    }
  }
  const seen = new Uint8Array(points.length / 3)
  for (const { p, t } of trees) shelter(Float32Array.from(points), Float32Array.from(slants), p, t, 0.3).forEach((d, i) => (seen[i] |= d >= 0 ? 1 : 0))
  return seen.length ? seen.filter((x) => !x).length / seen.length : 0
}

for (const body of Object.keys(BODIES)) {
  describe(`on the ${body} body`, () => {
    it('keeps every garment outside the body', async () => {
      const positions = shapes.get(body)!
      const form = new Form(formPlan(model), positions)
      const poor: string[] = []
      for (const { id, slot } of WARDROBE) {
        if (slot === 'shoes' || slot === 'hat' || slot === 'glasses') continue
        const garment = await fitGarment(wear(id), { model, positions })
        const { share, deepest } = depth(garment, form)
        if (share > 0.004) poor.push(`${id}: ${(share * 100).toFixed(2)}% inside, ${deepest.toFixed(1)} mm`)
        const covers = RECIPE.get(id)!.covers
        const chest = covers?.top ? bare(garment, form, true) : 0
        const hips = covers?.bottom ? bare(garment, form, false) : 0
        // straight ahead from the collarbone the view may leave through a wide neckline
        if (chest > 0.04) poor.push(`${id}: ${(chest * 100).toFixed(1)}% of the chest is bare`)
        if (hips > 0.01) poor.push(`${id}: ${(hips * 100).toFixed(1)}% of the hips is bare`)
        const open = holes(garment, form)
        if (open > 0.03) poor.push(`${id}: ${(open * 100).toFixed(1)}% of the views on hidden skin are open`)
      }
      expect(poor).toEqual([])
    }, 240000)
  })
}

it('hides the skin deep inside a loose coat, but not at its openings', () => {
  const form = new Form(formPlan(model), shapes.get('average')!)
  const cloth = Float32Array.from({ length: SKIN_VERTS * 3 }, (_, i) => form.base[i] + form.restNormals[form.plan.under[Math.floor(i / 3)] * 3 + (i % 3)] * 0.07)
  const inCoat = (v: number) => form.base[v * 3 + 1] > 0.75 && form.base[v * 3 + 1] < 1.4 && Math.abs(form.base[v * 3]) < 0.36
  const faces = triangulate(model.quads)
  const indices = faces.filter((_, i) => [0, 1, 2].every((k) => faces[i - (i % 3) + k] < SKIN_VERTS && inCoat(faces[i - (i % 3) + k])))
  const seen = (hides: Uint8Array, place: (x: number, y: number) => boolean) => {
    const list = [...hides].filter((_, v) => place(Math.abs(form.base[v * 3]), form.base[v * 3 + 1]))
    return list.filter((h) => !h).length / list.length
  }
  const hides = hiddenSkin(form, [{ positions: cloth, indices }], 0.045, 2, 0.012)
  expect(seen(hides, (x, y) => x < 0.2 && y > 1.12 && y < 1.3)).toBeLessThan(0.05)
  expect(seen(hides, (x, y) => x < 0.1 && y > 1.5)).toBe(1)
  expect(seen(hides, (x) => x > 0.42)).toBe(1)
  // without the look around every point the trunk stays there, and a raised arm pushes it out
  expect(seen(hiddenSkin(form, [{ positions: cloth, indices }], 0.045), (x, y) => x < 0.2 && y > 1.12 && y < 1.3)).toBeGreaterThan(0.3)
})

it('keeps tights off the skin right above a tight boot', () => {
  // a leg as a fine tube, with rings 4 mm apart, since photo clothes have such fine meshes
  const [rings, around] = [100, 40]
  const grid = <T>(make: (ring: number, step: number) => T[]) => Array.from({ length: rings * around }, (_, v) => make(Math.floor(v / around), v % around)).flat()
  const tube = (radius: number) => Float32Array.from(grid((ring, step) => [radius * Math.sin((step * 2 * Math.PI) / around), ring * 0.004, radius * Math.cos((step * 2 * Math.PI) / around)]))
  const leg = tube(0.05)
  const wrap = (slot: 'shoes' | 'socks', thick: number, top: number): FittedGarment => {
    const mesh = {
      positions: tube(0.05 + thick), normals: tube(1).map((x, i) => (i % 3 === 1 ? 0 : x)), uvs: new Float32Array(rings * around * 2),
      indices: Uint32Array.from(grid((ring, step) => {
        if (ring + 1 >= top) return []
        const [a, b] = [ring * around + step, ring * around + ((step + 1) % around)]
        return [a, b, b + around, a, b + around, a + around]
      })),
      bones: new Uint16Array(rings * around * 4), weights: Float32Array.from(grid(() => [1, 0, 0, 0])),
      bindIds: Uint32Array.from(grid((ring, step) => Array(3).fill(ring * around + step))), bindWeights: Float32Array.from(grid(() => [1, 0, 0])),
    }
    return { id: slot, slot, layer: 0, parts: [{ id: 'main', label: slot, mesh, fabric: FABRICS[0], color: '#000000', twoSided: true }], hides: new Uint8Array(SKIN_VERTS), covers: { top: false, bottom: false } }
  }
  const { positions } = press(wrap('socks', 0.009, rings), [wrap('shoes', 0.003, 50)], leg).parts[0].mesh
  const room = (ring: number) => Math.hypot(positions[ring * around * 3], positions[ring * around * 3 + 2]) - 0.05
  expect(room(30)).toBeLessThan(0.003)
  for (let ring = 51; ring < rings; ring++) expect(room(ring), `ring ${ring}`).toBeGreaterThan(0.0055)
})

describe('an outfit', () => {
  const items: OutfitItem[] = [wear('field-jacket'), wear('classic-tee'), wear('slim-jeans'), wear('leather-shoes')]

  it('keeps the order of the items and reuses what did not change', async () => {
    const body = { model, positions: shapes.get('average')! }
    const first = await fitOutfit(items, body)
    expect(first.map((g) => g.id)).toEqual(items.map((i) => i.garment))
    const again = await fitOutfit(items, body)
    again.forEach((g, i) => expect(g).toBe(first[i]))
    const dyed = await fitOutfit([items[0], { ...items[1], colors: { main: '#112233' } }, items[2], items[3]], body)
    expect(dyed[0]).toBe(first[0])
    expect(dyed[1]).not.toBe(first[1])
    expect(dyed[1].parts[0].color).toBe('#112233')
    expect(dyed[1].parts[0].mesh).toBe(first[1].parts[0].mesh)
  }, 90000)

  it('puts outer layers over inner ones and drops the hidden cloth', async () => {
    const body = { model, positions: shapes.get('average')! }
    const [jacket, tee] = await fitOutfit(items, body)
    const alone = await fitGarment(wear('classic-tee'), body)
    const count = (g: FittedGarment) => g.parts.reduce((s, p) => s + p.mesh.indices.length, 0)
    expect(count(tee)).toBeLessThan(count(alone) * 0.7)
    expect(jacket.layer).toBeGreaterThan(tee.layer)
  }, 90000)

  it('leaves no scraps of the inner cloth in the armpits', async () => {
    const body = { model, positions: shapes.get('average')! }
    const [shirt] = await fitOutfit([wear('crew-long-sleeve'), wear('field-jacket')], body)
    // cloth between the arm and the trunk that hangs together with nothing in sight
    let most = 0
    for (const { mesh: { positions: p, indices } } of shirt.parts) {
      const { id, count } = weldVertices(p, 1e-5)
      const root = Uint32Array.from({ length: count }, (_, i) => i)
      const find = (a: number): number => (root[a] === a ? a : (root[a] = find(root[a])))
      for (let i = 0; i < indices.length; i++) root[find(id[indices[i]])] = find(id[indices[i - (i % 3)]])
      const reach = new Map<number, number>()
      for (const v of indices) reach.set(find(id[v]), Math.max(reach.get(find(id[v])) ?? 0, Math.hypot(Math.abs(p[v * 3]) - 0.18, p[v * 3 + 1] - 1.22, p[v * 3 + 2])))
      for (const far of reach.values()) if (far < 0.14) most++
    }
    expect(most).toBe(0)
  }, 90000)

  it('presses loose clothes in below a jacket', async () => {
    const body = { model, positions: shapes.get('average')! }
    const [tee, jacket] = await fitOutfit([wear('relaxed-tee'), wear('field-jacket')], body)
    // seen from the skin, no visible point of the T-shirt lies beyond the jacket
    let [out, all] = [0, 0]
    for (const { mesh } of tee.parts) {
      if (!isCloth(mesh)) throw new Error('not cloth')
      const [skin, away, gap] = [new Float32Array(mesh.positions.length), new Float32Array(mesh.positions.length), [] as number[]]
      for (let v = 0; v < mesh.positions.length; v += 3) {
        for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) skin[v + c] += mesh.bindWeights[v + k] * body.positions[mesh.bindIds[v + k] * 3 + c]
        const d = [0, 1, 2].map((c) => mesh.positions[v + c] - skin[v + c])
        const l = Math.hypot(...d) || 1
        d.forEach((x, c) => (away[v + c] = x / l))
        gap.push(l)
      }
      for (const { mesh: cover } of jacket.parts)
        shelter(skin, away, cover.positions, cover.indices, 0.14, 0, false, true).forEach((t, i) => {
          if (t < 0 || gap[i] < 0.004) return
          all++
          if (gap[i] > t + 0.001) out++
        })
    }
    expect(all).toBeGreaterThan(200)
    expect(out / all).toBeLessThan(0.02)
  }, 90000)

  it('layers a jacket over clothes from a photo and gives their edges thickness', async () => {
    const body = { model, positions: shapes.get('average')! }
    const photo = photoSample(await fitGarment(wear('roll-neck'), body), body.positions)
    const scans = { [photo.id]: photo }
    const began = performance.now()
    const [alone] = await fitOutfit([wear(photo.id)], body, { scans })
    console.info(`photo top with ${photo.uvs.length / 2} vertices: ${Math.round(performance.now() - began)} ms`)
    const [top, jacket] = await fitOutfit([wear(photo.id), wear('field-jacket')], body, { scans })
    const lowest = (g: FittedGarment) => g.parts[0].mesh.positions.reduce((m, y, i) => (i % 3 === 1 ? Math.min(m, y) : m), 9)
    // the cloth ends where the picture ends, five centimetres above the edge of the mesh
    const raw = lowest(await fitGarment(wear('roll-neck'), body).then((g) => ({ ...g, parts: g.parts.slice(1) })))
    expect(lowest(alone) - raw).toBeGreaterThan(0.035)
    expect(depth(alone, new Form(formPlan(model), body.positions)).share).toBeLessThan(0.004)
    expect(jacket.layer).toBeGreaterThan(top.layer)
    expect(top.parts[0].mesh.indices.length).toBeLessThan(alone.parts[0].mesh.indices.length * 0.8)
    expect(top.parts[0].maps).toBe(photo.maps)
  }, 90000)

  it('lets a top from the photo hang over trousers, or go into them, as its layer says', async () => {
    const body = { model, positions: shapes.get('average')! }
    const photo = photoSample(await fitGarment(wear('roll-neck'), body), body.positions)
    const waist = async (layer: number) => {
      const own = { ...photo, layer }
      const [top, jeans] = await fitOutfit([wear(own.id), wear('straight-jeans')], body, { scans: { [own.id]: own } })
      const heights = (g: FittedGarment) => g.parts.flatMap(({ mesh }) => Array.from(new Set(mesh.indices), (v) => mesh.positions[v * 3 + 1]))
      return { hem: heights(top).reduce((a, b) => Math.min(a, b), 9), band: heights(jeans).reduce((a, b) => Math.max(a, b), 0) }
    }
    const [inside, outside] = [await waist(3), await waist(23)]
    // nobody sees the waistband below a jumper, and nothing of the jumper below the waistband
    expect(outside.band).toBeLessThan(inside.band - 0.05)
    expect(outside.hem).toBeLessThan(inside.hem - 0.03)
  }, 90000)

  it('is bound to the body it was cut for', async () => {
    const positions = shapes.get('average')!
    const [jeans] = await fitOutfit([wear('slim-jeans')], { model, positions })
    const { mesh } = jeans.parts[0]
    if (!isCloth(mesh)) throw new Error('not cloth')
    const { gap } = touch(mesh.positions, new Form(formPlan(model), positions).restTree)
    // every vertex holds on to skin close by: at most a little farther than the nearest place
    let far = 0
    for (let v = 0; v < gap.length; v++) {
      const d = [0, 1, 2].map((c) => mesh.positions[v * 3 + c] - [0, 1, 2].reduce((sum, k) => sum + mesh.bindWeights[v * 3 + k] * positions[mesh.bindIds[v * 3 + k] * 3 + c], 0))
      far = Math.max(far, Math.hypot(...d) - Math.abs(gap[v]))
      expect(mesh.bindWeights[v * 3] + mesh.bindWeights[v * 3 + 1] + mesh.bindWeights[v * 3 + 2]).toBeCloseTo(1, 4)
    }
    expect(far).toBeLessThan(0.03)
    const before = mesh.positions.slice()
    followBody([jeans], positions)
    expect(mesh.positions).toEqual(before)
  }, 90000)

  it('skips garments it does not know', async () => {
    const out = await fitOutfit([wear('no-such-thing'), wear('crew-socks')], { model, positions: shapes.get('average')! })
    expect(out.map((g) => g.id)).toEqual(['crew-socks'])
  })

  it('follows a slider and finds back', async () => {
    const [from, to] = [shapes.get('average')!, shapes.get('heavy')!]
    const [tee] = await fitOutfit([wear('fitted-tee')], { model, positions: from })
    const before = tee.parts[0].mesh.positions.slice()
    followBody([tee], to)
    followBody([tee], to)
    const { share } = depth(tee, new Form(formPlan(model), to))
    expect(share).toBeLessThan(0.25)
    const [back] = await fitOutfit([wear('fitted-tee')], { model, positions: from })
    expect(back.parts[0].mesh.positions).toEqual(before)
  }, 90000)
})
