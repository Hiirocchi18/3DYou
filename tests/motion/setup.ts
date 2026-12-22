import { readFileSync } from 'node:fs'
import { averageShape, BodyModel } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { BONE, makeRig, type Pose, type Rig, type WorldPose } from '@/body/skeleton'
import { readPack } from '@/core/pack'
import { qInv, qMul, type Quat } from '@/core/vec'

/** Lets the loaders of the app read public/assets without a server. */
export function serveAssets(): void {
  Object.assign(globalThis, {
    self: { location: { href: 'http://localhost/' } },
    fetch: async (url: string | URL) => new Response(new Uint8Array(readFileSync(String(url).replace(/^.*?assets\//, 'public/assets/')))),
  })
}

export const model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))

export interface TestBody {
  rig: Rig
  positions: Float32Array
}
export function body(macros: object = {}, details: Record<string, number> = {}): TestBody {
  const shape = averageShape()
  Object.assign(shape.macros, macros)
  Object.assign(shape.details, details)
  const positions = model.shape(shape)
  return { rig: makeRig(model.joints(positions)), positions }
}

export const BODIES: Record<string, TestBody> = {
  average: body(),
  slim: body({ frame: 0, weight: 0, height: 0.1 }),
  large: body({ weight: 1, muscle: 0.3 }, { waist: 1, hips: 1, belly: 0.9, hipWidth: 1 }),
  tall: body({ frame: 1, weight: 0.8, muscle: 1, height: 1 }),
}

/** Angle between two rotations. */
export function angle(a: Quat, b: Quat): number {
  const [x, y, z, w] = qMul(qInv(a), b)
  return 2 * Math.atan2(Math.hypot(x, y, z), Math.abs(w))
}
export const keep = (pose: Pose): Pose => ({ hip: [...pose.hip], q: pose.q.map((q) => [...q] as Quat) })
export const widest = (a: Pose, b: Pose) => Math.max(...a.q.map((q, i) => angle(q, b.q[i])))
export const ball = (world: WorldPose, side: 'l' | 'r') => world.p[BONE[`ball_${side}`]]
