import { writeFileSync } from 'node:fs'
import { loadReading, S } from './lib'
for (const key of process.argv.slice(2)) {
  const r: any = await loadReading(key)
  console.log(key, r.width, r.height, Object.keys(r))
  for (const id of [11, 12, 13, 14, 15, 16, 23, 24]) console.log(id, r.pose[id].x.toFixed(0), r.pose[id].y.toFixed(0), 'vis', r.pose[id].visibility.toFixed(2), 'world', r.world ? [r.world[id].x, r.world[id].y, r.world[id].z].map((v: number) => v.toFixed(2)).join(' ') : '')
  const hands = ['l', 'r'].map((k) => (r.hands[k] ? Array.from(r.hands[k].points ?? r.hands[k]) : null)) as (number[] | null)[]
  console.log('hands', hands.map((h) => h && [0, 5, 9, 17].map((i) => `${h[i * 3].toFixed(0)},${h[i * 3 + 1].toFixed(0)}`).join(' ')), JSON.stringify(Object.keys(r.hands.l ?? r.hands.r ?? {}).slice(0, 5)))
  writeFileSync(`${S}/lab/pose_${key}.json`, JSON.stringify({ w: r.width, h: r.height, pose: r.pose.map((p: any) => [p.x, p.y, p.visibility]), hands }))
}
