/**
 * Checks an exported GLB: npx tsx --tsconfig tsconfig.test.json tools/check-glb.ts avatar.glb
 * Lists its parts with their sizes, and everything that breaks the glTF rules or our own.
 */
import { readFileSync } from 'node:fs'
import { inspectGlb } from '../src/export/inspect'
import { JOINTS } from '../src/export/model'

const file = process.argv[2]
if (!file) {
  console.error('Name a GLB file')
  process.exit(2)
}
const bytes = new Uint8Array(readFileSync(file))
const { json, problems, meshes, animations, images } = inspectGlb(bytes)
const kb = (n: number) => `${Math.round(n / 1024)} kB`.padStart(9)
console.log(`${file}: ${(bytes.length / 1e6).toFixed(1)} MB, ${json.skins[0]?.joints.length} joints, ${meshes.reduce((n, m) => n + m.triangles, 0)} triangles`)
for (const m of meshes) console.log(`${kb(m.bytes)}  ${m.name}: ${m.vertices} vertices, ${m.triangles} triangles${m.morphs ? `, ${m.morphs} face units` : ''}`)
for (const i of images) console.log(`${kb(i.bytes)}  ${i.name}: ${i.width} x ${i.height} ${i.mime}`)
for (const a of animations) console.log(`${kb(a.bytes)}  ${a.name}: ${a.seconds.toFixed(2)} s, ${a.channels} tracks`)
if (json.skins[0]?.joints.map((j) => json.nodes[j].name).join() !== JOINTS.join()) problems.push('The joints are not those of src/body/skeleton.ts')
for (const problem of problems) console.error(`PROBLEM: ${problem}`)
process.exit(problems.length ? 1 : 0)
