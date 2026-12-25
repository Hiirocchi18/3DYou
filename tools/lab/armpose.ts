/** armpose.ts fitfile…: where the fitted body has shoulders, elbows, wrists (photo pixels, and metres) against the marks of the pose network */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { loadReading, S } from './lib'
import { projectPoints } from '@/core/raster'
import { BONE } from '@/body/skeleton'
for (const name of process.argv.slice(2)) {
  const key = name.match(/\d{3}/)![0], b = deserialize(readFileSync(`${S}/lab/${name}`)) as any, body = b.body ?? b, r = await loadReading(key)
  console.log(name, Object.keys(body).join(','))
  const p = body.state?.world?.p ?? body.world?.p, cam = body.camera
  for (const [bone, mark] of [['upperarm_l', 11], ['lowerarm_l', 13], ['hand_l', 15], ['upperarm_r', 12], ['lowerarm_r', 14], ['hand_r', 16]] as const) {
    const i = (BONE as any)[bone], at = Float32Array.from(p[i]), xy = projectPoints(cam, at) as any, q = r.pose[mark] as any
    console.log('  ', bone.padEnd(11), 'fit', xy[0].toFixed(0), xy[1].toFixed(0), '| network', q.x.toFixed(0), q.y.toFixed(0), 'seen', q.visibility.toFixed(2), '| at', [...at].map((v) => v.toFixed(2)).join(' '))
  }
}
