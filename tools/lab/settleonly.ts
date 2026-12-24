/** settleonly.ts from to keys...: repeats only the settling of the hands on the body fits that bodyonly.ts kept; prints how far the 21 marks of each hand are from the photo, before and after */
import { readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { averageShape } from '@/body/BodyModel'
import { skinMatrices } from '@/body/skeleton'
import { quadTriangles } from '@/fit/body'
import { Human, project, placeOf, skinPoints } from '@/fit/human'
import { distinctHands } from '@/fit/hands'
import { isTucked, settleHand, tuckHand } from '@/fit/tuck'
import { pixelsPerMetre } from '@/photo/scale'
import { loadBody, loadReading, S } from './lib'
const [from, to, ...keys] = process.argv.slice(2), model = await loadBody(), triangles = quadTriangles(model.quads)
for (const key of keys) {
  const r = await loadReading(key), reading = { ...r, hands: distinctHands(r.hands, r.pose, pixelsPerMetre(r.pose)) }, ppm0 = pixelsPerMetre(reading.pose), start = averageShape(); start.macros.age = 0.55
  const { x, camera, mask, ppm, state: old } = deserialize(readFileSync(`${S}/lab/${from}fit_${key}.bin`)), state = new Human(model, start, { frame: 0.3 }).evaluate(x), { rig, shape, world } = state
  const posed = new Float32Array(13380 * 3); skinPoints(model.shape(shape), model.skinBones, model.skinWeights, state.matrices, posed)
  const fingers = ['', 'thumb', 'index', 'middle', 'ring', 'pinky'], places = (s: string) => Array.from({ length: 21 }, (_, i) => (i === 0 ? `hand_${s}` : (i % 4 === 0 ? `${fingers[i >> 2]}_tip_${s}` : `${fingers[(i >> 2) + 1]}_0${i % 4}_${s}`)))
  const miss = (st: any, s: 'l' | 'r') => { const m = reading.hands[s]; if (!m) return 'no hand'; const ds = places(s).map((n, i) => { try { const [u, v] = project(camera, placeOf(st, n)); return (Math.hypot(u - m[i * 3], v - m[i * 3 + 1]) / ppm) * 1000 } catch { return NaN } }); const ok = ds.filter((d) => !Number.isNaN(d)); return `wrist ${ds[0].toFixed(0)} knuckles ${[5, 9, 13, 17].map((i) => ds[i].toFixed(0)).join('/')} all ${(ok.reduce((a, b) => a + b, 0) / ok.length).toFixed(0)}` }
  const tucked = { l: isTucked(reading, 'l', ppm0), r: isTucked(reading, 'r', ppm0) }
  console.log(key, 'body fit  l', miss(state, 'l'), '| r', miss(state, 'r')); console.log(key, 'old       l', miss(old, 'l'), '| r', miss(old, 'r'))
  const t = performance.now(); for (const side of ['l', 'r'] as const) (tucked[side] ? tuckHand : settleHand)({ model, reading, camera, mask, rig, posed, triangles, ppm }, world, side)
  state.matrices.set(skinMatrices(rig, world)); console.log(key, 'now       l', miss(state, 'l'), '| r', miss(state, 'r'), tucked, ((performance.now() - t) / 1000).toFixed(1), 's')
  writeFileSync(`${S}/lab/${to}fit_${key}.bin`, serialize({ x, state, camera, mask, ppm })) }
