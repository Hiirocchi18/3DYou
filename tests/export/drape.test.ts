import { beforeAll, describe, expect, it } from 'vitest'
import { newAvatar, wear } from '@/avatar/spec'
import type { FittedGarment } from '@/avatar/types'
import { averageShape, type BodyModel } from '@/body/BodyModel'
import { makeRig, restPose, skinMatrices, solvePose, type Rig } from '@/body/skeleton'
import { Drape, mixture } from '@/export/drape'
import { writeGlb } from '@/export/glb'
import { inspectGlb } from '@/export/inspect'
import { plainMaterial, type ModelMesh } from '@/export/model'
import { bakeClip, jointsOf, restClip, worldOf } from '@/export/motion'
import { fitGarment } from '@/wardrobe'
import { serveAssets } from '../motion/setup'
import { packsFromDisk } from '../wardrobe/packs'
import { loadBody } from '../wardrobe/setup'

let model: BodyModel
let positions: Float32Array
let rig: Rig
let rest: Float32Array<ArrayBuffer>
let dress: FittedGarment
beforeAll(async () => {
  serveAssets()
  packsFromDisk()
  model = await loadBody()
  positions = model.shape(averageShape())
  rig = makeRig(model.joints(positions))
  rest = Float32Array.from(skinMatrices(rig, solvePose(rig, restPose(rig))))
  dress = await fitGarment(wear('sundress'), { model, positions })
})
const at = async () => undefined

describe('mixture', () => {
  it('finds the few shapes behind many frames and never takes less than nothing of one', async () => {
    const shapes = [0, 1, 2].map((k) => Float32Array.from({ length: 90 }, (_, i) => (i % 3 === k ? Math.sin(i * (k + 1)) * 0.1 : 0)))
    const frames = Array.from({ length: 80 }, (_, f) => Float32Array.from({ length: 90 }, (_, i) => shapes.reduce((s, shape, k) => s + shape[i] * (0.5 + 0.5 * Math.sin(f * 0.13 * (k + 1))), 0)))
    const { shapes: found, weights } = await mixture(frames, 0.002, 20, at)
    expect(found.length).toBeLessThanOrEqual(6)
    weights.forEach((w, f) => {
      for (const share of w) expect(share >= 0 && share <= 1.0001).toBe(true)
      const left = frames[f].reduce((s, x, i) => s + (x - found.reduce((t, shape, k) => t + shape[i] * w[k], 0)) ** 2, 0)
      expect(Math.sqrt(left / 30)).toBeLessThan(0.0021)
    })
  })

  it('needs no shape for cloth that hangs still', async () => {
    expect((await mixture([new Float32Array(30), new Float32Array(30)], 0.004, 20, at)).shapes).toHaveLength(0)
  })
})

describe('a skirt in a file', () => {
  it('moves as on the stage in every movement, and hangs as it was cut at rest', async () => {
    const body = { model, positions }
    const drape = new Drape([dress], body, rest)
    const director = { rig, ...body, spec: newAvatar(), garments: [dress], drape }
    const animations = []
    for (const id of ['walk', 'sit', 'jog']) animations.push((await bakeClip(id, director, restPose(rig)))!)
    expect(drape.takes).toBe(3)
    const frames = drape['hanging'][0].frames
    const folds = await drape.folds()
    const [{ part, shapes, now, takes }] = folds
    expect(now.every((w) => w < 0.05)).toBe(true)
    expect(shapes.length).toBeGreaterThan(2)

    // every frame of the file against the cloth of the stage, vertex by vertex
    const count = part.mesh.positions.length / 3
    let start = 1
    animations.forEach((clip, a) => {
      expect(takes[a]).toHaveLength(clip.times.length * shapes.length)
      let [worst, most] = [0, 0]
      for (let f = 0; f < clip.times.length; f++) {
        const wanted = new Float32Array(count * 3)
        const whole = drape['shapeOf'](drape['hanging'][0].cloth, 0, frames[start + f], 'all')
        whole.index.forEach((v, i) => wanted.set(whole.positions.subarray(i * 3, i * 3 + 3), v * 3))
        const moved = Math.sqrt(wanted.reduce((s, x) => s + x * x, 0) / count)
        shapes.forEach((shape, k) => shape.index.forEach((v, i) => [0, 1, 2].forEach((c) => (wanted[v * 3 + c] -= takes[a][f * shapes.length + k] * shape.positions[i * 3 + c]))))
        worst = Math.max(worst, Math.sqrt(wanted.reduce((s, x) => s + x * x, 0) / count))
        most = Math.max(most, moved)
      }
      expect(worst).toBeLessThan(0.005)
      expect(worst).toBeLessThan(most * 0.3)
      start += clip.times.length
    })
    // loops of cloth close as well
    const n = shapes.length
    for (const k of shapes.keys()) expect(takes[0][takes[0].length - n + k]).toBeCloseTo(takes[0][k], 2)

    const { bones, weights, normals, indices } = part.mesh
    const mesh: ModelMesh = { name: 'Dress', material: 0, positions: part.mesh.positions, normals, uvs: null, colors: null, indices: Uint32Array.from(indices), bones: Uint16Array.from(bones), weights, morphs: shapes, expression: now }
    animations.forEach((clip, a) => (clip.shapes = [{ mesh: 0, weights: takes[a] }]))
    const still = { ...restClip(rig), shapes: [{ mesh: 0, weights: new Float32Array(2 * n) }] }
    const file = await writeGlb({ name: 'Test', images: [], materials: [plainMaterial('Cloth')], meshes: [mesh], joints: jointsOf(rig, worldOf(rig, rest)), animations: [...animations, still], matrices: rest, lift: 0, credits: [] }).arrayBuffer()
    const { json, problems, read } = inspectGlb(new Uint8Array(file))
    expect(problems).toEqual([])
    const walk = json.animations![0]
    const channel = walk.channels.find(({ target }) => target.path === 'weights')!
    expect(json.nodes[channel.target.node].name).toBe('Dress')
    expect([...read(walk.samplers[channel.sampler].output)]).toEqual([...takes[0]])
  }, 90000)
})
