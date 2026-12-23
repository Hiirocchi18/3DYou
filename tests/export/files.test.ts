import { unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { newAvatar } from '@/avatar/spec'
import { BONE, BONE_COUNT, makeRig, restPose, skinMatrices, solvePose } from '@/body/skeleton'
import { qAxis, qMul } from '@/core/vec'
import { packWeights, writeGlb } from '@/export/glb'
import { hairCards, hairPicture, KINDS } from '@/export/hairCards'
import { inspectGlb } from '@/export/inspect'
import { JOINTS, plainMaterial, type Model, type ModelMesh } from '@/export/model'
import { bakeClip, jointsOf, restClip, worldOf } from '@/export/motion'
import { writeObj } from '@/export/obj'
import { fillGaps } from '@/export/pictures'
import { posed } from '@/export/posed'
import { writeUsdz } from '@/export/usdz'
import { hairLevels } from '@/hair/skin'
import { averageShape } from '@/body/BodyModel'
import { CREDITS } from '@/export/credits'
import { clipInfo, HAND_CLIPS } from '@/motion'
import { serveAssets } from '../motion/setup'
import { loadBody } from '../render/setup'
import { strands } from '../project/setup'

serveAssets()
const body = await loadBody()
const positions = body.shape(averageShape())
const rig = makeRig(body.joints(positions))
const bent = restPose(rig)
bent.q[BONE.lowerarm_l] = qMul(bent.q[BONE.lowerarm_l], qAxis([0, 0, 1], 0.9))
bent.q[BONE.pelvis] = qMul(qAxis([0, 1, 0], 2.5), bent.q[BONE.pelvis])
const matrices = Float32Array.from(skinMatrices(rig, solvePose(rig, bent)))

/** A strip of skin along the left arm. */
function arm(): ModelMesh {
  const n = 3000
  const pick = Uint32Array.from({ length: n }, (_, i) => i * 4)
  const from = (data: ArrayLike<number>, size: number) => Float32Array.from({ length: n * size }, (_, i) => data[pick[Math.floor(i / size)] * size + (i % size)])
  return {
    name: 'Head', material: 0, positions: from(positions, 3), normals: Float32Array.from({ length: n * 3 }, (_, i) => (i % 3 === 1 ? 2 : 0)), uvs: Float32Array.from({ length: n * 2 }, (_, i) => (i % 7) / 7), colors: new Uint8Array(n * 4).fill(200),
    indices: Uint32Array.from({ length: n - (n % 3) }, (_, i) => i), bones: Uint16Array.from(from(body.skinBones, 4)), weights: from(body.skinWeights, 4),
    morphs: [
      { unit: 'jawOpen', index: Uint32Array.of(3, 70), positions: Float32Array.of(0, -0.01, 0, 0, -0.02, 0.01), normals: Float32Array.of(0, 0.1, 0, 0, 0, 0) },
      { unit: 'eyeBlinkLeft', index: new Uint32Array(0), positions: new Float32Array(0), normals: new Float32Array(0) },
    ],
    expression: [0.5, 0],
  }
}
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 4, 0, 0, 0, 2, 8, 6, 0])
const make = (changes: Partial<Model> = {}): Model => ({
  name: 'Test', images: [{ name: 'Skin colour', mime: 'image/png', width: 4, height: 2, bytes: png }], materials: [plainMaterial('Skin', { colorMap: 0, coat: [0.5, 0.1], alpha: 'mask' })],
  meshes: [arm()], joints: jointsOf(rig, worldOf(rig, matrices)), animations: [], matrices, lift: 0.02, credits: [], ...changes,
})
const read = async (model: Model) => inspectGlb(new Uint8Array(await writeGlb(model).arrayBuffer()))

describe('GLB', () => {
  it('follows the rules of the format', async () => {
    const { json, problems, meshes, images } = await read(make({ animations: [restClip(rig)] }))
    expect(problems).toEqual([])
    expect(json.skins[0].joints).toHaveLength(56)
    expect(json.skins[0].joints.map((j) => json.nodes[j].name)).toEqual(JOINTS)
    expect(meshes[0]).toMatchObject({ vertices: 3000, triangles: 1000, morphs: 2 })
    expect(json.meshes[0].extras?.targetNames).toEqual(['jawOpen', 'eyeBlinkLeft'])
    expect(json.meshes[0].weights).toEqual([0.5, 0])
    expect(images[0]).toMatchObject({ width: 4, height: 2 })
    expect(json.extensionsUsed).toEqual(['KHR_materials_clearcoat'])
    expect(json.extensionsRequired).toBeUndefined()
  })

  it('stands in the pose of the stage', async () => {
    const { json, read: values } = await read(make())
    // walk the nodes as a viewer does
    const world = (node: number): number[] => {
      const parent = json.nodes.findIndex((n) => n.children?.includes(node))
      const { translation: t = [0, 0, 0], rotation: q = [0, 0, 0, 1] } = json.nodes[node]
      const [x, y, z, w] = q
      const own = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0, 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, ...t, 1]
      return parent < 0 ? own : times(world(parent), own)
    }
    const times = (a: number[], b: ArrayLike<number>) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)] * b[Math.floor(i / 4) * 4 + k], 0))
    const inverse = values(json.skins[0].inverseBindMatrices)
    let worst = 0
    json.skins[0].joints.forEach((node, j) => {
      // the helpers beside upper and lower arms are included
      const m = times(world(node), inverse.subarray(j * 16, j * 16 + 16))
      m[13] -= 0.02
      for (let i = 0; i < 16; i++) if (i % 4 < 3) worst = Math.max(worst, Math.abs(m[i] - matrices[j * 16 + i]))
    })
    expect(worst).toBeLessThan(2e-4)
  })

  it('finds damage', async () => {
    const mesh = arm()
    mesh.indices[5] = 9999
    expect((await read(make({ meshes: [mesh] }))).problems.join()).toContain('missing vertices')
  })

  it('makes weights add up exactly', () => {
    const { joints, shares } = packWeights(Uint16Array.of(5, 6, 7, 8, 3, 9, 9, 9), Float32Array.of(0.333, 0.333, 0.333, 0, 1, 0, 0, 0))
    expect(shares.slice(0, 4).reduce((a, b) => a + b, 0)).toBe(65535)
    expect(Array.from(joints)).toEqual([5, 6, 7, 0, 3, 0, 0, 0])
  })
})

describe('movements', () => {
  const spec = newAvatar()
  it('close their loops and keep all joints', async () => {
    const director = { rig, model: body, positions, spec }
    const still = await bakeClip('pose-thinking', director, restPose(rig))
    expect(still?.turns).toHaveLength(56)
    expect(still?.hip).toHaveLength(6)
    const { problems, animations } = await read(make({ animations: [still!, restClip(rig)] }))
    expect(problems).toEqual([])
    expect(animations.map((a) => a.name)).toContain('Rest pose')
    expect(await bakeClip('no such clip', director, restPose(rig))).toBeNull()
  })

  it.each(['walk', 'idle', 'wave'])('%s runs smoothly and ends where it began', async (id) => {
    const clip = (await bakeClip(id, { rig, model: body, positions, spec }, restPose(rig)))!
    const { problems } = await read(make({ animations: [clip] }))
    expect(problems).toEqual([])
    let [jump, gap] = [0, 0]
    for (const { q } of clip.turns) {
      for (let f = 4; f < q.length; f += 4) jump = Math.max(jump, Math.hypot(q[f] - q[f - 4], q[f + 1] - q[f - 3], q[f + 2] - q[f - 2], q[f + 3] - q[f - 1]))
      const end = q.length - 4
      gap = Math.max(gap, 1 - Math.abs(q[0] * q[end] + q[1] * q[end + 1] + q[2] * q[end + 2] + q[3] * q[end + 3]))
    }
    expect(jump).toBeLessThan(0.4)
    if (clipInfo(id)?.loop) expect(gap).toBeLessThan(1e-6)
    expect(clip.times[clip.times.length - 1]).toBeCloseTo(clipInfo(id)!.duration, 1)
  })

  it('bakes both hands without touching the body', async () => {
    const id = HAND_CLIPS[3].id
    const clip = (await bakeClip(id, { rig, model: body, positions, spec }, restPose(rig)))!
    expect(clip.hip).toBeNull()
    expect(clip.turns).toHaveLength(32)
    expect((await read(make({ animations: [clip] }))).problems).toEqual([])
  })

  it('recovers joints from skin matrices', () => {
    const world = solvePose(rig, bent)
    const found = worldOf(rig, matrices)
    for (let b = 0; b < BONE_COUNT; b++) {
      expect(Math.hypot(...world.p[b].map((x, c) => x - found.p[b][c]))).toBeLessThan(1e-4)
      expect(Math.abs(world.q[b].reduce((s, x, c) => s + x * found.q[b][c], 0))).toBeGreaterThan(0.99999)
    }
  })
})

describe('files without a skeleton', () => {
  it('OBJ names its pictures and counts from one', async () => {
    const files = unzipSync(new Uint8Array(await (await writeObj(make({ meshes: [arm(), { ...arm(), name: 'Second part', uvs: null }] }))).arrayBuffer()))
    expect(Object.keys(files).sort()).toEqual(['avatar.mtl', 'avatar.obj', 'textures/1_Skin_colour.png'])
    const obj = new TextDecoder().decode(files['avatar.obj'])
    expect(obj.match(/^v /gm)).toHaveLength(6000)
    const faces = obj.match(/^f .*/gm)!
    expect(faces).toHaveLength(2000)
    expect(faces[0]).toBe('f 1/1/1 2/2/2 3/3/3')
    expect(faces[1000]).toBe('f 3001//3001 3002//3002 3003//3003')
    expect(obj).not.toMatch(/NaN|Infinity|undefined/)
    expect(new TextDecoder().decode(files['avatar.mtl'])).toContain('map_Kd textures/1_Skin_colour.png')
  })

  it('USDZ is stored without compression at multiples of 64 bytes', async () => {
    const bytes = new Uint8Array(await (await writeUsdz(make())).arrayBuffer())
    const view = new DataView(bytes.buffer)
    const names: string[] = []
    for (let at = 0; view.getUint32(at, true) === 0x04034b50; ) {
      const [method, size, name, extra] = [view.getUint16(at + 8, true), view.getUint32(at + 18, true), view.getUint16(at + 26, true), view.getUint16(at + 28, true)]
      names.push(new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + name)))
      const start = at + 30 + name + extra
      expect(method).toBe(0)
      expect(start % 64).toBe(0)
      at = start + size
    }
    expect(names).toEqual(['avatar.usda', 'textures/1_Skin_colour.png'])
    const text = new TextDecoder().decode(unzipSync(bytes)['avatar.usda'])
    expect(text.split('{').length).toBe(text.split('}').length)
    expect(text).not.toMatch(/NaN|Infinity|undefined/)
  })

  it('poses like the stage', () => {
    const mesh = arm()
    const out = posed({ matrices, lift: 0 }, mesh)
    expect(out.positions.every(Number.isFinite)).toBe(true)
    // the body has turned around
    expect(Math.abs(out.positions[0] - mesh.positions[0])).toBeGreaterThan(0.001)
  })
})

describe('hair ribbons', () => {
  const job = { layer: 'hair' as const, strands: strands(900, 12), levels: hairLevels(body, positions), center: [0, 1.6, 0] as [number, number, number] }
  it('are valid meshes that follow the head', async () => {
    const cards = hairCards(job)!
    const { mesh } = cards
    expect(mesh.indices.length).toBeGreaterThan(300)
    expect(mesh.indices.every((v) => v < mesh.positions.length / 3)).toBe(true)
    expect(mesh.positions.every(Number.isFinite)).toBe(true)
    const { problems } = await read(make({ meshes: [{ ...mesh, material: 0 }] }))
    expect(problems).toEqual([])
    expect(hairCards(job)!.mesh.positions).toEqual(mesh.positions)
  })
  it('have room between the hairs of the picture', () => {
    const { width, height, data } = hairPicture(256)
    let open = 0
    for (let i = 3; i < data.length; i += 4) if (data[i] < 128) open++
    expect(open / (width * height)).toBeGreaterThan(0.1)
    expect(open / (width * height)).toBeLessThan(0.7)
    // no hair crosses into the next kind
    for (let k = 0; k < KINDS; k++) for (let y = 0; y < height; y++) expect(data[(y * width + k * (width / KINDS)) * 4 + 3]).toBe(0)
  })
  it('are nothing without strands', () => expect(hairCards({ ...job, strands: strands(0, 12) })).toBeNull())
})

describe('pictures', () => {
  it('carry colour into the gaps and leave the surface alone', () => {
    const [w, h] = [16, 8]
    const data = new Uint8Array(w * h * 4)
    const covered = new Uint8Array(w * h)
    for (let y = 2; y < 6; y++) for (let x = 0; x < 4; x++) {
      covered[y * w + x] = 1
      data.set([200, 100, 50, 255], (y * w + x) * 4)
    }
    const before = data.slice()
    fillGaps(data, covered, w, h)
    for (let i = 0; i < w * h; i++) {
      expect(Array.from(data.subarray(i * 4, i * 4 + 3))).toEqual([200, 100, 50])
      if (covered[i]) expect(data[i * 4 + 3]).toBe(before[i * 4 + 3])
    }
  })
})

describe('credits', () => {
  it('have a licence and an address each, and every project the owner asked for', () => {
    for (const c of CREDITS) {
      expect(c.license).toMatch(/^(MIT|ISC|OFL-1\.1|Apache-2\.0|CC0 1\.0)$/)
      expect(c.url).toMatch(/^https:\/\//)
      expect(c.what && c.licence && c.by).toBeTruthy()
    }
    expect(CREDITS.map((c) => c.name)).toEqual(expect.arrayContaining(['humanoit', 'charbaby', 'mesh-2-hair', 'handcraft']))
  })
})
