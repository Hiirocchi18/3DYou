import { readFileSync, readdirSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
for (const f of readdirSync(`${S}/lab/faces`).sort()) {
  const { points: p } = deserialize(readFileSync(`${S}/lab/faces/${f}`)) as any, d = (a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1]), tall = d(10, 152)
  const o = (100 * d(13, 14)) / tall; if (o > 0.8) console.log(f.slice(0, 3), 'face', tall.toFixed(0), 'px; opening', o.toFixed(1), '% =', d(13, 14).toFixed(1), 'px; upper lip', ((100 * d(0, 13)) / tall).toFixed(1), 'lower', ((100 * d(14, 17)) / tall).toFixed(1), 'width', ((100 * d(61, 291)) / tall).toFixed(1))
}
