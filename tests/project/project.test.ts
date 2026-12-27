import { strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { newAvatar, wear } from '@/avatar/spec'
import { parsePack, writePack, type PackArray } from '@/core/pack'
import { specFromScan } from '@/scan'
import { packProject, packScan, packStrands, ProjectError, readProject, unpackScan, unpackStrands, type Project } from '@/project'
import { readSpec } from '@/project/check'
import { pictureSize } from '@/project/pictures'
import { gunzipSync } from 'node:zlib'
import { changedSpec, madeUpScan, strands } from './setup'
import { BONES } from '@/body/skeleton'
import { adjustToPose, poseToAdjust } from '@/studio/changes'

const close = (a: ArrayLike<number>, b: ArrayLike<number>, within: number) => {
  expect(a.length).toBe(b.length)
  let worst = 0
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]))
  expect(worst).toBeLessThanOrEqual(within)
}
const code = (promise: Promise<unknown>) => promise.then(() => 'opened', (error: unknown) => (error instanceof ProjectError ? error.code : String(error)))
const file = (files: Record<string, Uint8Array | string>) => new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v]))) as Uint8Array<ArrayBuffer>])

/** Changes a packed scan the way a hostile or broken program would. */
async function tampered(change: (data: Record<string, never>, arrays: Record<string, PackArray>) => void) {
  const { data, arrays } = parsePack<Record<string, never>>(new Uint8Array(gunzipSync(await packScan(madeUpScan()))).slice().buffer)
  change(data, arrays)
  return unpackScan(writePack(data, arrays))
}

describe('documents', () => {
  it('survive a round trip, every single value', () => {
    for (const spec of [newAvatar(), changedSpec()]) expect(readSpec(JSON.parse(JSON.stringify(spec)))).toEqual(spec)
  })
  it('lose what does not belong there', () => {
    const evil = JSON.parse('{"name":"A\\u202eB\\u0000","body":{"macros":{"age":0.1,"weight":1e99,"height":"tall"},"details":{"__proto__":5,"shoulders":9,"nonsense":1}},"skin":{"source":"../../etc/<script>"},"hair":{"color":"url(x)"},"outfit":[null,{"garment":"ok","colors":{"constructor":"#000000","main":"javascript:"}}],"motion":{"adjust":{"head":[1,2,"3"],"__proto__":[0,0,0]}},"face":{"expression":{"jawOpen":-4,"hack":1}}}')
    const spec = readSpec(evil)
    expect(spec.name).toBe('A B ')
    expect(spec.body.macros).toMatchObject({ age: 0.5, weight: 1, height: 0.5 })
    expect(spec.body.details).toEqual({ shoulders: 1 })
    expect(spec.skin.source).toBe(newAvatar().skin.source)
    expect(spec.hair.color).toBe(newAvatar().hair.color)
    expect(spec.outfit).toEqual([{ garment: 'ok', fabric: null, colors: {}, ease: 0, adjust: {} }])
    expect(spec.motion.adjust).toEqual({})
    expect(spec.face.expression).toEqual({ jawOpen: 0 })
  })
})

describe('scans', () => {
  it('survive a round trip in Node with raw pixels', async () => {
    const scan = madeUpScan()
    const bytes = await packScan(scan)
    const back = await unpackScan(bytes)
    close(back.residual, scan.residual, 1e-6)
    close(back.garments[0].offsets, scan.garments[0].offsets, 1e-6)
    close(back.hair!.positions, scan.hair!.positions, 2e-5)
    close(back.beard!.positions, scan.beard!.positions, 2e-5)
    const plain = (s: typeof scan) => ({ ...s, residual: 0, garments: s.garments.map((g) => ({ ...g, offsets: 0 })), hair: { ...s.hair, positions: 0 }, beard: { ...s.beard, positions: 0 } })
    expect(plain(back)).toEqual(plain(scan))
  })
  it('lead back to everything the person wore at first, a hat of the wardrobe too', async () => {
    const scan = madeUpScan()
    const home = specFromScan(await unpackScan(await packScan(scan)))
    expect(home).toEqual(specFromScan(scan))
    expect(home.outfit.at(-1)?.garment).toBe('beanie')
  })
  it('may come without offsets', async () => {
    expect((await unpackScan(await packScan({ ...madeUpScan(), residual: new Float32Array(0) }))).residual.length).toBe(0)
  })
  it('are refused when anything in them is wrong', async () => {
    const bad: Record<string, Parameters<typeof tampered>[0]> = {
      'triangle outside the list': (_, a) => (a['garment0.indices'][3] = 30),
      'bone that does not exist': (_, a) => (a['garment0.bones'][0] = 56),
      'body vertex that does not exist': (_, a) => (a['garment0.bindIds'][0] = 19158),
      'not a number': (_, a) => (a['garment0.uvs'][2] = NaN),
      endless: (_, a) => (a.light[2] = Infinity),
      'missing array': (_, a) => delete a.residual,
      'other kind of array': (_, a) => (a['hair.roots'] = new Float32Array(a['hair.roots'].length)),
      'huge count': (d) => Object.assign(d, { hair: { count: 1e9, points: 24 } }),
      'fraction of a hair': (d) => Object.assign(d, { hair: { count: 1.5, points: 24 } }),
      'short pose': (d) => Object.assign(d, { pose: { hip: [0, 0, 0], q: [[0, 0, 0, 1]] } }),
      'no name': (d) => Object.assign(d, { id: null }),
      'picture that is larger than its pixels': (d) => Object.assign(d, { photo: { width: 8000, height: 8000, codec: 'raw' } }),
      'picture that is too large': (d) => Object.assign(d, { photo: { width: 1e6, height: 1e6, codec: 'raw' } }),
      'picture without area': (d) => Object.assign(d, { photo: { width: 0, height: 0, codec: 'raw' } }),
    }
    for (const [what, change] of Object.entries(bad)) expect(await code(tampered(change)), what).toBe('damaged')
    expect(await code(tampered(() => undefined))).toBe('opened')
    expect(await code(tampered((d) => Object.assign(d, { version: 9 })))).toBe('newer')
    expect(await code(unpackScan(new Uint8Array(50)))).toBe('damaged')
    expect(await code(unpackScan((await packScan(madeUpScan())).slice(0, 5000)))).toBe('damaged')
  })
})

describe('project files', () => {
  const project = (): Project => ({ id: 'a', spec: changedSpec(), scan: madeUpScan(), hair: { 'mesh:1': strands(12, 8) }, thumbnail: null })
  it('hold document, scan and hair', async () => {
    const start = project()
    const back = await readProject(await packProject(start))
    expect(back.spec).toEqual(start.spec)
    expect(back.id).not.toBe('a')
    expect(back.scan?.garments[0].label).toBe('Shirt')
    close(back.hair['mesh:1'].positions, start.hair['mesh:1'].positions, 2e-5)
    // opened and written again, it is the same file
    expect(new Uint8Array(await (await packProject(back)).arrayBuffer())).toEqual(new Uint8Array(await (await packProject(start)).arrayBuffer()))
  })
  it('work without a scan', async () => {
    const back = await readProject(await packProject({ ...project(), scan: null, hair: {} }))
    expect(back.home).toBeNull()
    const home = { ...changedSpec(), outfit: [wear('hoodie')] }
    expect((await readProject(await packProject({ ...project(), scan: null, hair: {}, home }))).home).toEqual(home)
    expect([back.scan, back.spec.scan]).toEqual([null, null])
  })
  it('are told apart from other files', async () => {
    expect(await code(readProject(new Blob(['hello'])))).toBe('not-a-project')
    expect(await code(readProject(new Blob([])))).toBe('not-a-project')
    expect(await code(readProject(file({ 'word/document.xml': '<w/>' })))).toBe('not-a-project')
    expect(await code(readProject(file({ 'project.json': '{"format":"other","version":1}' })))).toBe('not-a-project')
    expect(await code(readProject(file({ 'project.json': '{"format":"3dyou","version":2}' })))).toBe('newer')
  })
  it('are refused when damaged', async () => {
    const bytes = new Uint8Array(await (await packProject(project())).arrayBuffer())
    expect(await code(readProject(new Blob([bytes.slice(0, bytes.length / 2)])))).toBe('damaged')
    expect(await code(readProject(file({ 'project.json': '{"format":' })))).toBe('damaged')
    expect(await code(readProject(file({ 'project.json': '{"format":"3dyou","version":1,"spec":{},"scan":true}' })))).toBe('damaged')
    expect(await code(readProject(file({ 'project.json': '{"format":"3dyou","version":1}' })))).toBe('damaged')
    const files = unzipSync(bytes)
    files['scan.pack'] = files['scan.pack'].slice(0, 900)
    expect(await code(readProject(file(files)))).toBe('damaged')
  })
  it('do not unpack more than they may', async () => {
    expect(await code(readProject(file({ 'project.json': new Uint8Array(3 * 1024 * 1024) })))).toBe('damaged')
  })
  it('keep nothing executable in the picture for the list', async () => {
    const header = '{"format":"3dyou","version":1,"spec":{},"scan":false,"hair":[]}'
    expect((await readProject(file({ 'project.json': header, thumbnail: '<svg onload="alert(1)"/>' }))).thumbnail).toBeNull()
  })
})

it('reads the size of pictures from their first bytes', () => {
  const webp = (kind: string, rest: number[]) => Uint8Array.from([...strToU8('RIFF'), 0, 0, 0, 0, ...strToU8('WEBP'), ...strToU8(kind), 0, 0, 0, 0, ...rest, ...new Array<number>(20).fill(0)])
  expect(pictureSize(webp('VP8L', [0x2f, 0x3f, 0xc1, 0x31, 0]))).toEqual([320, 200])
  expect(pictureSize(webp('VP8 ', [0, 0, 0, 0x9d, 1, 0x2a, 0x40, 1, 200, 0]))).toEqual([320, 200])
  expect(pictureSize(webp('VP8X', [0, 0, 0, 0, 0x3f, 1, 0, 199, 0, 0]))).toEqual([320, 200])
  expect(pictureSize(strToU8('not a picture, though long enough to look'))).toBeNull()
})

it('packs hair small', async () => {
  const hair = strands(500, 24)
  const bytes = await packStrands(hair)
  close((await unpackStrands(bytes)).positions, hair.positions, 2e-5)
})

it('gives back a pose made by hand with the hips where they were', () => {
  // every bone turned, so that the hips are one entry more than there are bones
  const pose = { hip: [0.02, 0.958, -0.03] as [number, number, number], q: BONES.map((_, i) => [Math.sin(0.1 + i * 0.01), 0, 0, Math.cos(0.1 + i * 0.01)] as [number, number, number, number]) }
  const { motion } = readSpec({ motion: { clip: 'pose', adjust: poseToAdjust(pose) } })
  const back = adjustToPose(motion.adjust)
  expect(back.hip).toEqual(pose.hip)
  back.q.forEach((q, i) => q.forEach((x, k) => expect(x).toBeCloseTo(pose.q[i][k], 4)))
})
