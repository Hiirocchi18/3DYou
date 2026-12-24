/** eyemarks.ts keys...: writes eyemarks_<key>.json: irises and openings of the eyes as shares of the photo */
import { writeFileSync } from 'node:fs'
import { OPENINGS } from '@/fit/skin'
import { loadReading, S } from './lib'
import { raw } from './stage'
for (const key of process.argv.slice(2)) {
  const reading = await loadReading(key), p = reading.face!.points, im = raw(key), at = (i: number) => [p[i * 3] / im.width, p[i * 3 + 1] / im.height]
  const eyes = [[468, 469, 471], [473, 474, 476]].map(([c, a, b], e) => ({ iris: at(c), radius: Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1]) / 2 / im.width, opening: OPENINGS[e].map(at) }))
  writeFileSync(`${S}/lab/eyemarks_${key}.json`, JSON.stringify({ width: im.width, height: im.height, eyes }))
}
