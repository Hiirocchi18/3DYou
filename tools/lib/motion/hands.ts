/** Handcraft's 64 takes for one hand as compact curves. The left hand is the exact mirror image. */
import { readFileSync } from 'node:fs'
import { packInts } from '@/core/codec'
import type { Quat, Vec3 } from '@/core/vec'
import { mirrorCurve, type HandNode, type HandsData } from '@/motion/hands'
import { motions, unpack } from '@vendor/handcraft/retarget/glb.js'

const ROOT = '.sources/handcraft/'
const STEP = 2
const SCALE = 8191

interface Take {
  id: string
  label: string
  group: string
  loop: boolean
  frames: number
  duration: number
  entry: string
  exit: string
}

/** The moments that Handcraft's own preview shows as stills (preview/views.js). */
function stills(): Record<string, number> {
  const source = readFileSync(`${ROOT}preview/views.js`, 'utf8')
  const table = /keyframes = \{([^}]*)\}/.exec(source)
  if (!table) throw new Error('views.js of Handcraft has changed')
  return Object.fromEntries([...table[1].matchAll(/(\w+): (\d+)/g)].map(([, id, frame]) => [id, +frame]))
}

export function readHands() {
  const bank = unpack(readFileSync(`${ROOT}library/hands.glb`))
  const catalog = JSON.parse(readFileSync(`${ROOT}library/catalog.json`, 'utf8')) as { rate: number; groups: string[]; takes: Take[] }
  const nodes = bank.doc.nodes
  const poster = stills()
  const node = (name: string) => nodes.findIndex((n) => n.name === name)
  const joints = ['hand', ...['index', 'middle', 'ring', 'pinky', 'thumb'].flatMap((f) => [1, 2, 3].map((k) => `${f}_0${k}`))]
  const rig = (side: string): HandNode[] =>
    ['lowerarm', ...joints].map((name) => {
      const n = nodes[node(`${name}_${side}`)]
      return { name: `${name}_${side}`, translation: n.translation as Vec3, rotation: n.rotation as Quat }
    })
  const clips = motions(bank)
  const curves = (id: string, side: string) =>
    joints.map((name, i) => {
      const clip = clips.get(i ? `${id}_${side}` : `${id}_${side}_wrist`)
      const key = clip?.keys.find((k) => k.node === node(`${name}_${side}`))
      if (!key) throw new Error(`${id} has no curve for ${name}`)
      return key.values
    })

  const arrays: Record<string, Uint8Array<ArrayBuffer>> = {}
  let worst = 0
  const takes = catalog.takes.map(({ id, label, group, loop, frames, duration, entry, exit }) => {
    const right = curves(id, 'r')
    const left = curves(id, 'l')
    const count = Math.ceil((frames - 1) / STEP) + 1
    const values = new Int32Array(count * 48)
    for (let f = 0; f < count; f++) {
      const from = Math.min(frames - 1, f * STEP)
      right.forEach((curve, j) => {
        const q = Array.from(curve.subarray(from * 4, from * 4 + 4)) as Quat
        const s = q[3] < 0 ? -1 : 1
        for (let c = 0; c < 3; c++) values[(f * 16 + j) * 3 + c] = Math.round(q[c] * s * SCALE)
        const m = mirrorCurve(q)
        const l = left[j].subarray(from * 4, from * 4 + 4)
        const d = Math.abs(m[0] * l[0] + m[1] * l[1] + m[2] * l[2] + m[3] * l[3])
        worst = Math.max(worst, 2 * Math.acos(Math.min(1, d)))
      })
    }
    // the change of the change is smaller still for these smooth curves
    const steps = values.map((v, i) => (i < 48 ? v : v - values[i - 48]))
    arrays[id] = packInts(steps, 48)
    return { id, label, group, loop, frames: count, duration: ((count - 1) * STEP) / catalog.rate, seam: entry !== exit, poster: +(poster[id] / catalog.rate).toFixed(2), source: duration }
  })
  if (worst > 0.002) throw new Error(`Left and right takes differ by ${worst} radians`)
  const data: HandsData = { scale: SCALE, rigs: { l: rig('l'), r: rig('r') }, takes: takes.map(({ id, frames, duration }) => ({ id, frames, duration })) }
  const list = takes.map(({ id, label, group, loop, duration, seam, poster: at }) => ({ id, label, group, duration: +duration.toFixed(3), loop, poster: at, ...(seam ? { seam } : {}) }))
  return { data, arrays, list, groups: catalog.groups }
}
