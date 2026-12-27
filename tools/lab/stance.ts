/** stance.ts prefix keys...: how trunk and legs lean towards the camera (degrees, + = the lower end is nearer) in the fits <prefix>fit_<key>.bin, and how far the feet are from below the trunk */
import { existsSync, readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { BONE } from '@/body/skeleton'
import { S } from './lib'
const [prefixes, ...keys] = process.argv.slice(2)
for (const key of keys) {
  const f = prefixes.split(',').map((p) => `${S}/lab/${p}fit_${key}.bin`).find(existsSync); if (!f) continue
  const { state } = deserialize(readFileSync(f)), p = state.world.p, at = (n: string) => p[(BONE as any)[n]], mid = (a: number[], b: number[]) => a.map((v, i) => (v + b[i]) / 2)
  const neck = at('neck_01'), hip = mid(at('thigh_l'), at('thigh_r')), knee = mid(at('calf_l'), at('calf_r')), foot = mid(at('foot_l'), at('foot_r'))
  const lean = (a: number[], b: number[]) => (Math.atan2(b[2] - a[2], a[1] - b[1]) * 180) / Math.PI
  const [trunk, thigh, shin, leg] = [lean(neck, hip), lean(hip, knee), lean(knee, foot), lean(hip, foot)]
  console.log(key, f.split('/').pop()!.slice(0, 3), 'trunk', trunk.toFixed(0).padStart(4), 'thighs', thigh.toFixed(0).padStart(4), 'shins', shin.toFixed(0).padStart(4), 'legs', leg.toFixed(0).padStart(4), 'bent', (leg - trunk).toFixed(0).padStart(4), '  feet aside of the trunk', (foot[0] - (neck[0] + hip[0]) / 2).toFixed(2), 'ahead', (foot[2] - (neck[2] + hip[2]) / 2).toFixed(2))
}
