/**
 * Builds everything in public/assets/motion and the generated lists in src/motion: body clips from Mesh2Motion
 * (CC0), hand curves from Handcraft (MIT), the reference figures and the still poses.
 * Run with `npx tsx --tsconfig tsconfig.test.json tools/build-motion.ts` after fetching the sources (tools/README.md).
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { averageShape, BodyModel } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { BONES, makeRig, type Pose } from '@/body/skeleton'
import { readPack, writePack } from '@/core/pack'
import { decodeClip, encodeClip, sampleClip } from '@/motion/clip'
import { bodyFigure, type Figure, type StoredFigure } from '@/motion/figure'
import { newPose } from '@/motion/fk'
import type { HandsData } from '@/motion/hands'
import type { ClipInfo } from '@/motion/library'
import type { StoredPose } from '@/motion/poses'
import { ENTRIES } from './lib/motion/catalogue'
import { finishClip, headingOf, paceOf, straighten } from './lib/motion/loops'
import { readHands } from './lib/motion/hands'
import { buildIdle, buildPose, MOMENTS, PLANS, storePose } from './lib/motion/poses'
import { readClip, readMannequin } from './lib/motion/source'

const OUT = 'public/assets/motion/'
const only = process.argv.slice(2)
mkdirSync(OUT, { recursive: true })
const zip = (bytes: Uint8Array) => gzipSync(bytes, { level: 9 })

const short = (x: number, digits = 4) => +x.toFixed(digits)
const store = (figure: Figure, rest: boolean): StoredFigure => {
  const { rig, handSkin: _, ...parts } = figure
  const joints = Object.fromEntries(Object.entries(rig.joints).filter(([name]) => BONES.includes(name) || /_tip_|toe_/.test(name)))
  return JSON.parse(JSON.stringify({ joints, rest: rest ? rig.rest : null, ...parts }, (_, x) => (typeof x === 'number' ? short(x, 5) : x))) as StoredFigure
}

const mannequin = await readMannequin()
const model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))
const positions = model.shape(averageShape())
const average = bodyFigure(makeRig(model.joints(positions)), model, positions)
writeFileSync('src/motion/figures.json', JSON.stringify({ mannequin: store(mannequin.figure, true), average: store(average, false) }) + '\n')

const lines = (rows: object[]) => `[\n${rows.map((x) => `  ${JSON.stringify(x)}`).join(',\n')}\n]\n`
const hands = readHands()
const handBytes = zip(writePack(hands.data, hands.arrays))
writeFileSync(`${OUT}hands.pack`, handBytes)
writeFileSync('src/motion/hands.json', lines(hands.list))
console.log(`${hands.list.length} hand clips, ${(handBytes.length / 1024).toFixed(0)} kB`)

const handPack = await readPack<HandsData>(new Uint8Array(handBytes))
const poses: StoredPose[] = PLANS.map((plan) => ({ id: plan.id, label: plan.label, group: plan.group, made: 'average', still: plan.still ?? 0.8, look: plan.look ?? 1, ...storePose(buildPose(average, handPack, plan)) }))

if (!only.length) for (const f of readdirSync(OUT)) if (f.startsWith('clip-')) rmSync(OUT + f)
let bytes = 0
let worst = 0
const list: ClipInfo[] = []
/** Encodes one clip, checks what comes back, and writes it. */
async function write(id: string, frames: Pose[], duration: number, loop: boolean) {
  const { data, arrays } = encodeClip({ id, duration: short(duration), loop, heading: short(headingOf(frames)) }, frames)
  const packed = zip(writePack(data, arrays))
  const back = decodeClip(await readPack(new Uint8Array(packed)))
  frames.forEach((f, i) => f.q.forEach((q, b) => {
    const d = Math.abs(q.reduce((s, x, c) => s + x * back.q[(i * 52 + b) * 4 + c], 0))
    worst = Math.max(worst, 2 * Math.acos(Math.min(1, d)))
  }))
  writeFileSync(`${OUT}clip-${id}.pack`, packed)
  bytes += packed.length
  if (process.env.VERBOSE) console.log(id.padEnd(18), (packed.length / 1024).toFixed(1).padStart(6), 'kB', duration.toFixed(2), loop ? 'loop' : 'once', 'moving', data.moving.length)
  return back
}

const idle = buildIdle(average, handPack)
await write('idle', idle.frames, idle.duration, true)
list.push({ id: 'idle', label: 'Standing relaxed', group: 'Standing', made: 'average', still: 0.35, look: 1, duration: idle.duration, loop: true, poster: 0 })

for (const { file, once, poster, from = 0, ...entry } of ENTRIES) {
  if (only.length && !only.includes(entry.id)) continue
  const fps = file.includes('golf') || file.includes('fishing') ? 30 : 24
  const raw = await readClip(mannequin, file, fps)
  if (from) {
    const skip = Math.round((from / raw.duration) * (raw.frames.length - 1))
    raw.duration *= 1 - skip / (raw.frames.length - 1)
    raw.frames = raw.frames.slice(skip)
  }
  raw.frames = straighten(mannequin.figure, raw.frames)
  const { frames, duration, loop } = finishClip(mannequin.figure, raw, once)
  const back = await write(entry.id, frames, duration, loop)
  for (const { clip, at, ...moment } of MOMENTS) if (clip === entry.id) poses.push({ ...moment, made: 'mannequin', ...storePose(sampleClip(back, at, newPose())) })
  const pace = loop ? short(paceOf(mannequin.figure, frames, duration), 3) : 0
  list.push({ ...entry, duration: short(duration), loop, poster: short((poster ?? 0.4) * duration, 2), ...(pace > 0.25 ? { pace } : {}) })
}
console.log(`${list.length} clips, ${(bytes / 1024).toFixed(0)} kB, largest error ${((worst * 180) / Math.PI).toFixed(2)} degrees`)
if (!only.length) {
  writeFileSync('src/motion/poses.json', lines(poses))
  writeFileSync('src/motion/clips.json', lines(list))
}
