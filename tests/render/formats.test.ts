import { DataTexture, type BufferGeometry, type Mesh, type Texture } from 'three/webgpu'
import { expect, it } from 'vitest'
import { AvatarView, type Stage } from '@/render'
import { createLightUniforms } from '@/render/lightUniforms'
import { loadBody, loadHead } from './setup'

/** WebGPU reads vertices from at most eight buffers, in steps of four bytes, and three.js knows single values only as 32 bits. */
function problems({ attributes }: BufferGeometry): string[] {
  const list = Object.entries(attributes).filter(([, a]) => (a.itemSize * a.array.BYTES_PER_ELEMENT) % 4 !== 0 || (a.itemSize === 1 && a.array.BYTES_PER_ELEMENT !== 4))
  return [...list.map(([name]) => name), ...(Object.keys(attributes).length > 8 ? ['too many buffers'] : [])]
}

it('gives WebGPU only vertices it can read', async () => {
  const plain = new DataTexture(new Uint8Array(4), 1, 1) as Texture
  const pack = await loadHead()
  const stage = { assets: { skin: { masks: [plain, plain, plain], relief: plain, head: pack.data }, head: { pack, teeth: plain, tongue: plain, brows: plain, eye: plain } }, light: createLightUniforms(), environment: plain, eyeLight: null, softLight: null, addView: () => {}, removeView: () => {}, touch: () => {} } as unknown as Stage
  const view = new AvatarView(await loadBody(), stage)
  const meshes: Mesh[] = []
  view.root.traverse((o) => 'geometry' in o && meshes.push(o as Mesh))
  expect(meshes.length).toBeGreaterThan(8)
  expect(meshes.flatMap((m) => problems(m.geometry).map((p) => `${m.name || (m.material as { name: string }).name}: ${p}`))).toEqual([])
})
