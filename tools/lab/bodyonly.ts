/** bodyonly.ts tag keys...: only fitBody, keeps {x, state, camera, mask, ppm} as <tag>fit_<key>.bin, so that armfit.ts can compare before and after hands were settled */
import { writeFileSync } from 'node:fs'
import { serialize } from 'node:v8'
import { averageShape } from '@/body/BodyModel'
import { fitBody } from '@/fit/body'
import { distinctHands } from '@/fit/hands'
import { pixelsPerMetre } from '@/photo/scale'
import { loadBody, loadReading, S } from './lib'
const [tag, ...keys] = process.argv.slice(2), model = await loadBody()
for (const key of keys) {
  const r = await loadReading(key), reading = { ...r, hands: distinctHands(r.hands, r.pose, pixelsPerMetre(r.pose)) }, start = averageShape(); start.macros.age = 0.55
  const t = performance.now(), { x, state, camera, mask, ppm } = fitBody(model, reading, { start, frameSpread: 0.3, height: null, onRound: (n) => console.log(key, 'round', n, ((performance.now() - t) / 1000).toFixed(0)) })
  writeFileSync(`${S}/lab/${tag}fit_${key}.bin`, serialize({ x, state, camera, mask, ppm })); console.log(key, 'done', ((performance.now() - t) / 1000).toFixed(0), 's') }
