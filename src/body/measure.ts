/** Body measurements taken from the mesh the way a tape would take them: around the body, bridging hollows. */
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { BONES, TWISTS } from '@/body/skeleton'

/** All in metres. */
export interface Measurements {
  height: number
  chest: number
  waist: number
  hips: number
  insideLeg: number
  shoulders: number
}

/** By bone number. The helpers that spread the twist are all in the arms. */
const isArm = [...BONES.map((name) => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/.test(name)), ...TWISTS.map(() => true)]
const plans = new WeakMap<BodyModel, Uint32Array>()

/** Edges of the trunk and thighs. Arms hang beside the body and must not end up inside the tape. */
function trunkEdges(model: BodyModel): Uint32Array {
  const known = plans.get(model)
  if (known) return known
  const arm = new Uint8Array(SKIN_VERTS)
  for (let v = 0; v < SKIN_VERTS; v++) {
    let w = 0
    for (let k = 0; k < 4; k++) if (isArm[model.skinBones[v * 4 + k]]) w += model.skinWeights[v * 4 + k]
    arm[v] = w > 0.42 ? 1 : 0
  }
  const seen = new Set<number>()
  const { quads } = model
  for (let i = 0; i < quads.length; i += 4)
    for (let k = 0; k < 4; k++) {
      const a = quads[i + k]
      const b = quads[i + ((k + 1) % 4)]
      if (a !== b && a < SKIN_VERTS && b < SKIN_VERTS && !arm[a] && !arm[b]) seen.add(Math.min(a, b) * 65536 + Math.max(a, b))
    }
  const edges = new Uint32Array(seen.size * 2)
  let n = 0
  for (const e of seen) {
    edges[n++] = Math.floor(e / 65536)
    edges[n++] = e % 65536
  }
  plans.set(model, edges)
  return edges
}

/** Length of the shortest band around points on a plane (their convex hull). */
export function bandLength(points: [number, number][]): number {
  if (points.length < 3) return 0
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: [number, number][]) => {
    const out: [number, number][] = []
    for (const q of list) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2], out[out.length - 1]]
        if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 0) break
        out.pop()
      }
      out.push(q)
    }
    return out.slice(0, -1)
  }
  const hull = [...half(p), ...half(p.reverse())]
  return hull.reduce((sum, a, i) => {
    const b = hull[(i + 1) % hull.length]
    return sum + Math.hypot(a[0] - b[0], a[1] - b[1])
  }, 0)
}

export function measureBody(model: BodyModel, positions: ArrayLike<number>): Measurements {
  const edges = trunkEdges(model)
  const joints = model.joints(positions)
  /** `reach` leaves out what lies further to the side: the insides of the arms at chest height. */
  const around = (y: number, reach = Infinity): number => {
    const points: [number, number][] = []
    for (let i = 0; i < edges.length; i += 2) {
      const a = edges[i] * 3
      const b = edges[i + 1] * 3
      const [ya, yb] = [positions[a + 1], positions[b + 1]]
      if (ya < y === yb < y) continue
      const t = (y - ya) / (yb - ya)
      const x = positions[a] + (positions[b] - positions[a]) * t
      if (Math.abs(x) <= reach) points.push([x, positions[a + 2] + (positions[b + 2] - positions[a + 2]) * t])
    }
    return bandLength(points)
  }
  const scan = (from: number, to: number, better: (a: number, b: number) => boolean, reach?: number) => {
    let best = around(from, reach)
    for (let i = 1; i <= 12; i++) {
      const l = around(from + ((to - from) * i) / 12, reach)
      if (better(l, best)) best = l
    }
    return best
  }
  const more = (a: number, b: number) => a > b
  const less = (a: number, b: number) => a < b

  const hip = joints.thigh_l[1]
  const shoulder = joints.upperarm_l[1]
  const trunk = shoulder - hip
  // between the legs: the lowest skin on the middle line
  let crotch = hip
  for (let v = 0; v < SKIN_VERTS; v++) if (Math.abs(positions[v * 3]) < 0.012 && positions[v * 3 + 1] < crotch) crotch = positions[v * 3 + 1]
  // the tape lies on the bones on top of the shoulders, a little outside the joints
  const across = Math.hypot(joints.upperarm_l[0] - joints.upperarm_r[0], joints.upperarm_l[2] - joints.upperarm_r[2])
  return {
    height: model.height(positions),
    chest: scan(shoulder - trunk * 0.21, shoulder - trunk * 0.42, more, joints.upperarm_l[0]),
    waist: scan(hip + trunk * 0.28, hip + trunk * 0.5, less),
    hips: scan(crotch + 0.01, hip + trunk * 0.12, more),
    insideLeg: crotch,
    shoulders: across + 0.055 * (model.height(positions) / 1.7),
  }
}
