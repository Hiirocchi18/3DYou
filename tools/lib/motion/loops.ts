/** Closes loops, and measures heading and walking pace. */
import { BONE_COUNT, type Pose } from '@/body/skeleton'
import { dist, ease, qDot, qInv, qMul, rotate, slerp, sub, type Quat, type Vec3 } from '@/core/vec'
import { lowest, type Figure } from '@/motion/figure'
import { copyPose, fk, newWorld } from '@/motion/fk'
import { jointAngles, limitPose } from '@/motion/posing'
import type { RawClip } from './source'

/** Elbows and knees that bend the wrong way for some frames, mostly in tumbling clips, are straightened. */
export function straighten({ rig }: Figure, frames: Pose[]): Pose[] {
  return frames.map((pose) => limitPose(rig, pose, ['lowerarm_l', 'lowerarm_r', 'calf_l', 'calf_r'].filter((b) => jointAngles(rig, pose, b)[0] < -0.12)))
}

/** Joint positions relative to the hips on the ground plane. */
const layout = (figure: Figure, pose: Pose): Vec3[] => {
  const w = fk(figure.rig, pose, newWorld())
  const { leg } = figure.rig
  return w.p.map((p) => sub(p, [pose.hip[0] * leg, 0, pose.hip[2] * leg]))
}
const gapOf = (a: Vec3[], b: Vec3[]) => a.reduce((m, p, i) => Math.max(m, dist(p, b[i])), 0)

export interface Finished extends RawClip {
  loop: boolean
  /** Distance between the ends that had to be closed, in metres. */
  gap: number
}

/**
 * Decides whether a clip is a loop. Some sources repeat the first frame at the end, others stop one frame
 * short of it. Both come out with a last frame that is exactly the first one.
 */
export function finishClip(figure: Figure, { frames, duration }: RawClip, once = false): Finished {
  const n = frames.length
  if (once || n < 4) return { frames, duration, loop: false, gap: 0 }
  const at = (i: number) => layout(figure, frames[i])
  const seam = gapOf(at(n - 1), at(0))
  const step = Math.max(gapOf(at(0), at(1)), gapOf(at(n - 2), at(n - 1)), 0.003)
  const faces = (p: Pose) => rotate(p.q[0], [0, 0, 1])
  const turned = dist(faces(frames[0]), faces(frames[n - 1]))
  if (seam > Math.max(0.045, 1.6 * step + 0.005) || turned > 0.35) return { frames, duration, loop: false, gap: seam }
  const out = frames.map((f) => copyPose(f))
  const closed = seam <= Math.max(0.006, 0.35 * step) || (seam > 1.6 * step + 0.005 && seam <= 0.045)
  if (!closed) {
    out.push(copyPose(frames[0]))
    keepSigns(out)
    return { frames: out, duration: (duration * n) / (n - 1), loop: true, gap: seam }
  }
  // spread what is left over the last third of a second
  const reach = Math.min(n - 1, 9)
  const last = frames[n - 1]
  const fix = last.q.map((q, b) => {
    const d = qMul(qInv(q), frames[0].q[b])
    return (d[3] < 0 ? d.map((x) => -x) : d) as Quat
  })
  for (let i = n - 1 - reach; i < n; i++) {
    const t = ease((i - (n - 1 - reach)) / reach)
    for (let b = 0; b < BONE_COUNT; b++) out[i].q[b] = qMul(frames[i].q[b], slerp([0, 0, 0, 1], fix[b], t))
    for (let c = 0; c < 3; c++) out[i].hip[c] += (frames[0].hip[c] - last.hip[c]) * t
  }
  out[n - 1] = copyPose(frames[0])
  keepSigns(out)
  return { frames: out, duration, loop: true, gap: seam }
}

function keepSigns(frames: Pose[]): void {
  for (let f = 1; f < frames.length; f++) frames[f].q.forEach((q, b) => qDot(q, frames[f - 1].q[b]) < 0 && (frames[f].q[b] = q.map((x) => -x) as Quat))
}

export function headingOf(frames: Pose[]): number {
  let x = 0
  let z = 0
  for (const f of frames) {
    const d = rotate(f.q[0], [0, 0, 1])
    x += d[0]
    z += d[2]
  }
  return Math.atan2(x, z)
}

/** Speed of the ground under planted feet in leg lengths per second, for clips that walk on the spot. */
export function paceOf(figure: Figure, frames: Pose[], duration: number): number {
  const dt = duration / (frames.length - 1)
  const worlds = frames.map((f) => fk(figure.rig, f, newWorld()))
  const speeds: number[] = []
  for (const [group, bone] of [['footL', 'l'], ['footR', 'r']] as const) {
    const ball = bone === 'l' ? 47 : 51
    for (let i = 1; i < worlds.length; i++) {
      const down = (k: number) => lowest(figure, worlds[k], group) < 0.02
      if (down(i) && down(i - 1)) speeds.push(Math.hypot(worlds[i].p[ball][0] - worlds[i - 1].p[ball][0], worlds[i].p[ball][2] - worlds[i - 1].p[ball][2]) / dt)
    }
  }
  speeds.sort((a, b) => a - b)
  return (speeds[speeds.length >> 1] ?? 0) / figure.rig.leg
}
