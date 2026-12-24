/** teethpoke.ts head.pack name keys...: least distance (mm) from crowns and gums to the outer skin over them, negative = outside; for strong expressions */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from '/home/user/3DYou/node_modules/three/build/three.webgpu.js'
import { MeshBVH } from '/home/user/3DYou/node_modules/three-mesh-bvh/src/index.js'
import { averageShape, SKIN_VERTS } from '@/body/BodyModel'
import { UPPER_ROW } from '@/body/mouth'
import { triangulate, vertexNormals } from '@/core/mesh'
import { readPack } from '@/core/pack'
import { Teeth } from '@/render/Teeth'
import { inMouthMap } from '@/render/mouthLight'
import { loadBody, S } from './lib'
const [pack, name, ...keys] = process.argv.slice(2), model = await loadBody(), head: any = await readPack<any>(new Uint8Array(readFileSync(pack))), teeth: any = new Teeth(head, model)
const tris = head.arrays['teeth.tris'], tint = head.arrays['teeth.tint'], uvs = (model as any).uvs, uq = (model as any).uvQuads, inside = new Uint8Array(SKIN_VERTS)
model.quads.forEach((v: number, i: number) => { if (v < SKIN_VERTS && (inMouthMap(uvs[uq[i] * 2], uvs[uq[i] * 2 + 1]) || inMouthMap(uvs[uq[i] * 2], 1 - uvs[uq[i] * 2 + 1]))) inside[v] = 1 })
const all = triangulate(model.quads).filter((_: number, i: number, a: any) => { const t = i - (i % 3); return [0, 1, 2].every((k) => a[t + k] < SKIN_VERTS && !inside[a[t + k]]) })
const lim = (a: any, sides = 1) => a
const EX: Record<string, any> = { rest: {}, smile: { mouthSmileLeft: 1, mouthSmileRight: 1 }, laugh: { mouthSmileLeft: 1, mouthSmileRight: 1, jawOpen: 0.4, mouthUpperUpLeft: 0.5, mouthUpperUpRight: 0.5 }, open: { jawOpen: 0.8 }, stretch: { mouthStretchLeft: 1, mouthStretchRight: 1 }, press: { mouthPressLeft: 1, mouthPressRight: 1, mouthRollUpper: 1, mouthRollLower: 1 }, frown: { mouthFrownLeft: 1, mouthFrownRight: 1 }, left: { mouthLeft: 1 }, lower: { mouthLowerDownLeft: 1, mouthLowerDownRight: 1 }, sneer: { noseSneerLeft: 1, noseSneerRight: 1, mouthUpperUpLeft: 1, mouthUpperUpRight: 1 }, back: { jawOpen: 0.2, mouthDimpleLeft: 1, mouthDimpleRight: 1 } }
const at = (rest: Float32Array, ex: any) => {
  const live = model.express(rest.slice(), ex) as Float32Array; teeth.setBody(rest); teeth.place(live); const p: Float32Array = teeth.positions
  const near = all.filter((_: number, i: number, a: any) => { const t = i - (i % 3); return live[a[t] * 3 + 1] > 1.42 * (live[132 * 3 + 1] / 1.55) - 0.02 && live[a[t] * 3 + 2] > 0.02 && live[a[t] * 3 + 1] < live[132 * 3 + 1] })
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(live.slice(0, SKIN_VERTS * 3), 3)); g.setIndex([...near]); const tree = new MeshBVH(g)
  const n = vertexNormals(p, tris), ray = new Ray(new Vector3(), new Vector3()), out: any[] = [[Infinity, 0, 0], [Infinity, 0, 0], [Infinity, 0, 0]]; let poked = 0, worst: any = [0, 0, 0]
  const zc = live[UPPER_ROW.edge * 3 + 2] - 0.035
  for (let i = 0; i < p.length / 3; i += 3) { const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], l = Math.hypot(x, z - zc), face = (n[i * 3] * x + n[i * 3 + 2] * (z - zc)) / l; if (z < zc || face < 0.5) continue
    ray.origin.set(x, y, z); ray.direction.set(x / l, 0, (z - zc) / l); const h: any = tree.raycastFirst(ray, DoubleSide), k = tint[i * 4 + 3] === 0 ? 2 : Math.abs(x) < 0.009 ? 0 : 1
    if (h && h.distance < 0.03) { if (h.distance < out[k][0] && h.face.normal.dot(ray.direction) > 0.2) out[k] = [h.distance, x, y - live[132 * 3 + 1]] }
    else { ray.direction.negate(); const g2: any = tree.raycastFirst(ray, DoubleSide); if (g2 && g2.distance < 0.012 && g2.face.normal.dot(ray.direction) < -0.2) { poked++; if (g2.distance > worst[0]) worst = [g2.distance, x, y - live[132 * 3 + 1]] } } }
  return out.map(([d, x, y]) => `${(d * 1000).toFixed(1)}@${(x * 1000).toFixed(0)},${(y * 1000).toFixed(0)}`).join(' ') + (poked ? ` POKED ${poked} by ${worst.map((v: number) => (v * 1000).toFixed(1)).join(',')}` : '')
}
const some = (m: any) => { const a = averageShape(); return model.shape({ ...a, macros: { ...a.macros, ...m } }).slice() as Float32Array }
if (process.env.BODIES) for (const [b, m] of Object.entries({ average: {}, thin: { weight: 0.1, muscle: 0.3, frame: 0 }, heavy: { weight: 1, muscle: 0.4, frame: 1 }, old: { age: 1, height: 0.2 }, tall: { height: 1, muscle: 1, frame: 1 } })) { const plain = some(m); for (const [n, e] of Object.entries(EX)) console.log(b.padEnd(7), n.padEnd(8), at(plain, e)) }
for (const k of keys) { const file = `${S}/lab/${name}_${k}.bin`; if (!existsSync(file)) continue; const { scan } = deserialize(readFileSync(file)) as any, rest = model.shape(scan.shape).slice() as Float32Array; for (let i = 0; i < scan.residual.length; i++) rest[i] += scan.residual[i]
  for (const [n, e] of Object.entries({ photo: scan.expression, ...EX })) console.log(k, n.padEnd(8), at(rest, e)) }
