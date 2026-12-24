/** floor.ts name keys...: levels the floor below the shoes of stored scans: height of both soles before and after, tilt in degrees, movement of the feet in cm */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { makeRig, skinMatrices, solvePose } from '@/body/skeleton'
import { skinPositions } from '@/core/mesh'
import { add, dot, qInv, rotate, sub, type Vec3 } from '@/core/vec'
import { levelFloor, lowest } from '@/fit/ground'
import { loadBody, S } from './lib'
const [name, ...keys] = process.argv.slice(2), model = await loadBody(), cm = (v: number) => (v * 100).toFixed(1), deg = (v: number) => ((v * 180) / Math.PI).toFixed(1)
for (const k of keys) { const file = `${S}/lab/${name}_${k}.bin`; if (!existsSync(file)) continue
  const { scan } = deserialize(readFileSync(file)) as any, rest = model.shape(scan.shape).slice() as Float32Array; for (let i = 0; i < scan.residual.length; i++) rest[i] += scan.residual[i]
  const rig = makeRig(model.joints(rest)) as any, skin = skinMatrices(rig, solvePose(rig, scan.pose)), soles: Record<'l' | 'r', number[]> = { l: [], r: [] }, back = qInv(scan.camera.rotation), eye = scan.camera.position as Vec3
  for (const g of scan.garments.filter((g: any) => g.slot === 'shoes')) { const at = g.offsets.slice() as Float32Array; for (let i = 0; i < at.length; i += 3) for (let j = 0; j < 3; j++) for (let c = 0; c < 3; c++) at[i + c] += g.bindWeights[i + j] * rest[g.bindIds[i + j] * 3 + c]
    const p = skinPositions(at, g.bones, g.weights, skin); for (let i = 0; i < p.length; i += 3) soles[at[i] > 0 ? 'l' : 'r'].push(...rotate(back, sub([p[i], p[i + 1], p[i + 2]], eye))) }
  if (!soles.l.length || !soles.r.length) { console.log(k, 'no pair of shoes'); continue }
  const up = rotate(back, [0, 1, 0]), h = (u: Vec3, s: 'l' | 'r', m: Vec3 = [0, 0, 0]) => dot(u, add(lowest(soles[s], u), m)), f = levelFloor(up, soles), [a, b] = [lowest(soles.l, up), lowest(soles.r, up)]
  console.log(k, 'height l-r before', cm(h(up, 'l') - h(up, 'r')), 'after', cm(h(f.up, 'l', f.move.l) - h(f.up, 'r', f.move.r)), 'tilt', deg(Math.acos(Math.min(1, dot(up, f.up)))), 'of camera', deg(Math.asin(up[2])), '->', deg(Math.asin(f.up[2])), 'roll', deg(Math.asin(up[0])), '->', deg(Math.asin(f.up[0])), 'feet move', cm(Math.hypot(...f.move.l)), cm(Math.hypot(...f.move.r)), 'apart', a.map((v, c) => cm(v - b[c])).join(' ')) }
