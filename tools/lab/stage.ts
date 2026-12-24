/** Cached results of the slower stages: skin and clothes registration per photo. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { serialize, deserialize } from 'node:v8'
import type { BodyModel } from '@/body/BodyModel'
import { triangulate } from '@/core/mesh'
import type { Rgba } from '@/core/image'
import { fitSkin } from '@/fit/skin'
import { fitCloth } from '@/fit/cloth'
import { measureSurface } from '@/fit/surface'
import { fitted } from './cache'
import { S } from './lib'
export function raw(name: string): Rgba { const b = readFileSync(`${S}/lab/raw/${name}.bin`); const [width, height] = new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + 8)); return { width, height, data: new Uint8ClampedArray(b.buffer.slice(b.byteOffset + 8, b.byteOffset + 8 + width * height * 4)) } }
const keep = <T,>(file: string, fresh: boolean, make: () => T): T => { if (!fresh && existsSync(file)) return deserialize(readFileSync(file)); const v = make(); writeFileSync(file, serialize(v)); return v }
export async function staged(model: BodyModel, key: string, { skin = false, cloth = false } = {}) {
  const h = await fitted(model, key), tris = triangulate(model.quads)
  const s = keep(`${S}/lab/skin_${key}.bin`, skin, () => {
    const head = measureSurface(h.r.head, h.r.head.matte, h.camera, h.posed, tris, 0.1), body = measureSurface(h.r.body, h.mask, h.camera, h.posed, tris, 0.16)
    return fitSkin({ model, rest: h.rest, posed: h.posed, expression: h.expression, matrices: h.matrices, triangles: tris, camera: h.camera, head, body, bodyMask: h.mask, face: h.r.face })
  })
  const c = keep(`${S}/lab/cloth_${key}.bin`, cloth, () => { const f = fitCloth({ model, rest: h.rest, posed: h.posed, matrices: h.matrices, skinTriangles: tris, view: h.r.body, mask: h.mask, camera: h.camera }); return { body: f.body, points: f.points } })
  return { h, tris, skin: s, cloth: c, photo: raw(key) }
}
