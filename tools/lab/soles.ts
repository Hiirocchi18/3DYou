/** soles.ts name keys...: heights of the lowest points of each shoe and each bare foot above the floor (mm) in the photo's pose and at rest, as the studio shows them */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { makeRig, restPose, skinMatrices, solvePose } from '@/body/skeleton'
import { skinPositions } from '@/core/mesh'
import { stanceOf, standIn } from '@/fit/shoeStance'
import { fitScanGarment, soleDepth } from '@/wardrobe'
import { loadBody, S } from './lib'
const [name, ...keys] = process.argv.slice(2), model = await loadBody(), mm = (v: number) => (v * 1000).toFixed(0)
for (const k of keys) { const file = `${S}/lab/${name}_${k}.bin`; if (!existsSync(file)) continue
  const { scan } = deserialize(readFileSync(file)) as any, rest = model.shape(scan.shape).slice() as Float32Array; for (let i = 0; i < scan.residual.length; i++) rest[i] += scan.residual[i]
  const rig = makeRig(model.joints(rest)) as any, garments = scan.garments.map((g: any) => { try { return fitScanGarment({ garment: g.id, fabric: null, colors: {}, ease: 0.5 } as any, g, { model, positions: rest } as any) } catch (e) { console.log((e as Error).stack?.split("\n").slice(0, 4).join(" | ")); return null } }).filter(Boolean)
  const shoes = garments.filter((g: any) => g.slot === 'shoes').flatMap((g: any) => g.parts.map((p: any) => p.mesh)), stance = stanceOf(shoes, rig), lift = stance.raise.l || stance.raise.r ? stance.depth : soleDepth(garments)
  const row = (tag: string, from: any) => { const pose = { hip: [...from.hip], q: from.q.slice() } as any; standIn(stance, rig, pose, { l: true, r: true }); const skin = skinMatrices(rig, solvePose(rig, pose)), low = { l: Infinity, r: Infinity }, bare = { l: Infinity, r: Infinity }
    for (const m of shoes) { const p = skinPositions(m.positions, m.bones, m.weights, skin); for (let v = 0; v < p.length / 3; v++) { const s = m.positions[v * 3] > 0 ? 'l' : 'r'; low[s] = Math.min(low[s], p[v * 3 + 1] + lift) } }
    const p = skinPositions(rest.subarray(0, 13380 * 3), model.skinBones, model.skinWeights, skin); for (let v = 0; v < 13380; v++) if (rest[v * 3 + 1] < 0.12) { const s = rest[v * 3] > 0 ? 'l' : 'r'; bare[s] = Math.min(bare[s], p[v * 3 + 1] + lift) }
    return `${tag}: shoes l ${mm(low.l)} r ${mm(low.r)} bare l ${mm(bare.l)} r ${mm(bare.r)}` }
  console.log(k, 'lift', mm(lift), 'raise', stance.raise.l.toFixed(2), stance.raise.r.toFixed(2), '|', row('photo', scan.pose), '|', row('rest', restPose(rig))) }
