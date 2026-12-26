/** marksof.ts keys...: marks_<key>.json, the face marks in pixels of the photo */
import { writeFileSync } from 'node:fs'
import { loadReading, S } from './lib'
for (const key of process.argv.slice(2)) { const f = ((await loadReading(key)) as any).face?.points; if (f) writeFileSync(`${S}/lab/marks_${key}.json`, JSON.stringify(Array.from({ length: f.length / 3 }, (_, i) => [f[i * 3], f[i * 3 + 1]]))) }
