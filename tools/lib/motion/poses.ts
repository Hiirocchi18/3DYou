/**
 * The still poses, written as intentions: where feet and hands are, how the trunk leans, where the head looks.
 * Lengths are in metres on the average body, angles in degrees. Fingers come from Handcraft. Some poses
 * are moments of library clips.
 */
import { BONE, followChildren, restPose, SIDES, solvePose, toPose, type Pose, type Side } from '@/body/skeleton'
import type { Pack } from '@/core/pack'
import { across, add, cross, mul, qAxis, qBasis, qMul, qUnit, rotate, sub, unit, type Quat, type Vec3 } from '@/core/vec'
import { lowest, type Figure } from '@/motion/figure'
import { fitHandClip, HAND_BONES, sampleHand, type HandClip, type HandsData } from '@/motion/hands'
import type { StoredPose } from '@/motion/poses'
import { bendTrunk, elbowPole, placeLimb } from '@/motion/posing'

const rad = Math.PI / 180

interface FootPlan {
  /** Ball of the foot: outwards from the middle and forwards. */
  at: [out: number, front: number]
  /** Toes outwards. */
  toe?: number
  /** Heel raised, by angle. */
  heel?: number
  /** Height of the ball above the ground. */
  up?: number
  knee?: Vec3
  /** Sole direction for legs that do not stand, as pitch about the side axis. */
  pitch?: number
}
interface ArmPlan {
  /** Wrist, outwards from the middle, height and forwards, relative to the frame `of`. */
  at: Vec3
  of?: 'world' | 'chest' | 'hips' | 'head'
  elbow?: Vec3
  /** Direction out of the palm, and from wrist to knuckles. Outwards is positive x on both sides. */
  palm?: Vec3
  point?: Vec3
  fingers?: [take: string, time: number]
}
interface Plan {
  id: string
  label: string
  group: StoredPose['group']
  still?: number
  look?: number
  eyes?: 'closed'
  hips?: { side?: number; front?: number; drop?: number; height?: number; turn?: number; tilt?: number; lean?: number }
  /** Forward, left and lean for the three spine joints together. */
  back?: Vec3
  neck?: Vec3
  head?: Vec3
  shoulders?: { up?: number; front?: number }
  feet: Record<Side, FootPlan>
  arms: Record<Side, ArmPlan>
}

const RELAXED: [string, number] = ['Rest', 0.85]
/** An arm that hangs with a soft elbow. */
const hang = (out = 0.245, front = 0.035, height = 0.0): ArmPlan => ({ at: [out, -0.485 + height, front], of: 'chest', elbow: [0.45, 0, -1], palm: [-1, 0, -0.28], point: [-0.05, -1, 0.16], fingers: RELAXED })
const both = <T>(x: T): Record<Side, T> => ({ l: x, r: x })
const onHip = (fingers: [string, number] = ['Rest', 0.85]): ArmPlan => ({ at: [0.205, 0.105, 0.0], of: 'hips', elbow: [1, 0.05, -0.35], palm: [-0.9, -0.25, -0.35], point: [-0.35, -0.42, 0.85], fingers })

export const PLANS: Plan[] = [
  { id: 'pose-relaxed', label: 'Relaxed', group: 'Standing', still: 1, look: 1, hips: { side: 0.012, lean: -1 }, back: [1, 0, 1], neck: [3, 0, 0], feet: { l: { at: [0.105, 0.02], toe: 9 }, r: { at: [0.12, 0.045], toe: 14 } }, arms: { l: hang(), r: hang(0.25, 0.05) } },
  { id: 'pose-contrapposto', label: 'Weight on one leg', group: 'Standing', still: 1, look: 1, hips: { side: 0.055, lean: -6, turn: -4, front: -0.005 }, back: [0, 4, 9], neck: [3, 4, -4], shoulders: { up: 0 }, feet: { l: { at: [0.07, 0.0], toe: 8 }, r: { at: [0.17, 0.12], toe: 28, knee: [0.35, 0, 1] } }, arms: { l: hang(0.25, 0.0), r: hang(0.235, 0.07, 0.01) } },
  { id: 'pose-hands-on-hips', label: 'Hands on hips', group: 'Standing', still: 0.8, look: 1, back: [-2, 0, 0], neck: [1, 0, 0], feet: both({ at: [0.145, 0.02], toe: 14 }), arms: both(onHip()) },
  { id: 'pose-one-hand-on-hip', label: 'One hand on the hip', group: 'Standing', still: 0.9, look: 1, hips: { side: 0.05, lean: -5, turn: 10 }, back: [0, -4, 8], neck: [2, -8, -4], feet: { l: { at: [0.07, 0.0], toe: 12 }, r: { at: [0.17, 0.13], toe: 24 } }, arms: { l: onHip(), r: hang(0.24, 0.05) } },
  { id: 'pose-power', label: 'Power pose', group: 'Standing', still: 0.7, look: 1, hips: { drop: 0.005 }, back: [-5, 0, 0], neck: [-3, 0, 0], shoulders: { front: -4 }, feet: both({ at: [0.245, 0.02], toe: 18 }), arms: both({ ...onHip(['Resolve', 2.25]), palm: [-0.55, -0.8, -0.2], point: [-0.75, 0.15, 0.6], at: [0.235, 0.12, 0.01] }) },
  { id: 'pose-wave', label: 'Waving', group: 'Standing', still: 0.8, look: 1, hips: { side: 0.02, lean: -2 }, back: [0, 0, 3], neck: [1, 0, -5], feet: { l: { at: [0.1, 0.0], toe: 8 }, r: { at: [0.13, 0.05], toe: 16 } }, arms: { l: hang(), r: { at: [0.33, 0.21, 0.17], of: 'chest', elbow: [0.6, -1, -0.1], palm: [0.05, 0, 1], point: [0.22, 1, 0.05], fingers: ['Wave', 0.73] } } },
  { id: 'pose-welcome', label: 'Open arms', group: 'Standing', still: 0.7, look: 1, back: [-2, 0, 0], neck: [1, 0, 0], feet: { l: { at: [0.11, 0.0], toe: 10 }, r: { at: [0.13, 0.06], toe: 16 } }, arms: both({ at: [0.45, -0.14, 0.27], of: 'chest', elbow: [0.35, -1, -0.2], palm: [-0.25, 0.75, 0.6], point: [0.75, 0.05, 0.65], fingers: ['Easy', 0.92] }) },
  { id: 'pose-clasped', label: 'Hands together', group: 'Standing', still: 0.9, look: 1, hips: { side: 0.01 }, back: [1, 0, 0], neck: [3, 0, 0], feet: both({ at: [0.1, 0.02], toe: 12 }), arms: { l: { at: [0.075, 0.02, 0.165], of: 'hips', elbow: [1, 0, -0.35], palm: [0, 0.0, -1], point: [-0.8, -0.62, 0.05], fingers: ['Easy', 0.92] }, r: { at: [0.085, 0.045, 0.2], of: 'hips', elbow: [1, 0, -0.35], palm: [0, -0.1, -1], point: [-0.85, -0.55, 0.05], fingers: ['Easy', 0.92] } } },
  { id: 'pose-behind-back', label: 'Hands behind the back', group: 'Standing', still: 0.9, look: 1, back: [-1, 0, 0], neck: [2, 0, 0], shoulders: { front: -7 }, feet: both({ at: [0.13, 0.02], toe: 14 }), arms: { l: { at: [0.085, 0.06, -0.155], of: 'hips', elbow: [1, 0, -0.75], palm: [0, 0, -1], point: [-0.9, -0.4, -0.05], fingers: ['Easy', 0.92] }, r: { at: [0.085, 0.035, -0.19], of: 'hips', elbow: [1, 0, -0.75], palm: [0, 0, -1], point: [-0.9, -0.35, -0.05], fingers: ['Easy', 0.92] } } },
  { id: 'pose-thinking', label: 'Thinking', group: 'Standing', still: 0.9, look: 0.7, hips: { side: 0.035, lean: -3 }, back: [3, 0, 4], neck: [6, 6, -2], feet: { l: { at: [0.08, 0.0], toe: 10 }, r: { at: [0.15, 0.09], toe: 22 } }, arms: { l: { at: [-0.06, -0.255, 0.21], of: 'chest', elbow: [0.6, -1, -0.1], palm: [0, 0.35, -1], point: [-1, 0.12, 0.05], fingers: ['Easy', 0.92] }, r: { at: [0.065, 0.025, 0.225], of: 'chest', elbow: [0.4, -1, 0.05], palm: [-0.55, 0.25, -0.8], point: [-0.35, 0.95, -0.1], fingers: ['Fidget', 0.92] } } },
  { id: 'pose-peace', label: 'Peace sign', group: 'Standing', still: 0.8, look: 1, hips: { side: 0.03, lean: -3 }, back: [0, 0, 5], neck: [1, 0, 6], feet: { l: { at: [0.09, 0.0], toe: 8 }, r: { at: [0.15, 0.08], toe: 20 } }, arms: { l: onHip(), r: { at: [0.27, 0.15, 0.2], of: 'chest', elbow: [0.5, -1, -0.1], palm: [0, 0.05, 1], point: [-0.12, 1, 0.05], fingers: ['Two', 0.98] } } },
  { id: 'pose-thumbs-up', label: 'Thumbs up', group: 'Standing', still: 0.8, look: 1, hips: { side: 0.02, lean: -2 }, back: [0, 0, 2], neck: [1, 0, -4], feet: { l: { at: [0.1, 0.0], toe: 10 }, r: { at: [0.14, 0.06], toe: 18 } }, arms: { l: hang(), r: { at: [0.24, -0.06, 0.31], of: 'chest', elbow: [0.45, -1, -0.2], palm: [-1, 0, 0.15], point: [0, 0.2, 1], fingers: ['Approve', 0.98] } } },
  { id: 'pose-over-shoulder', label: 'Over the shoulder', group: 'Standing', still: 0.7, look: 0.5, hips: { side: 0.03, lean: -3, turn: 128 }, back: [0, -22, 4], neck: [2, -34, 0], head: [0, -24, 4], feet: { l: { at: [0.09, 0.0], toe: 8 }, r: { at: [0.13, 0.08], toe: 16 } }, arms: { l: hang(0.245, 0.02), r: hang(0.24, 0.05) } },
  { id: 'pose-hands', label: 'Showing both hands', group: 'Standing', still: 0.5, look: 1, feet: both({ at: [0.11, 0.02], toe: 12 }), arms: both({ at: [0.21, 0.03, 0.24], of: 'chest', elbow: [0.45, -1, -0.15], palm: [0, 0, 1], point: [0.05, 1, 0.05], fingers: ['Halt', 0.93] }) },
  { id: 'pose-lunge', label: 'Lunge', group: 'Moving', still: 0.4, look: 0.8, hips: { front: 0.02, height: 0.6 }, back: [3, 0, 0], neck: [0, 0, 0], feet: { l: { at: [0.1, 0.46], toe: 2 }, r: { at: [0.1, -0.52], toe: 0, heel: 48, knee: [0.05, -0.6, 1] } }, arms: both(onHip()) },
  { id: 'pose-chair', label: 'On a chair', group: 'Sitting', still: 0.7, look: 1, hips: { height: 0.5, front: -0.2 }, back: [6, 0, 0], neck: [0, 0, 0], feet: both({ at: [0.125, 0.33], toe: 8 }), arms: both({ at: [0.135, 0.155, 0.31], of: 'hips', elbow: [0.8, -0.6, -0.5], palm: [-0.05, -1, 0], point: [-0.12, -0.2, 1], fingers: RELAXED }) },
  { id: 'pose-floor', label: 'On the floor, leaning back', group: 'Sitting', still: 0.6, look: 1, hips: { height: 0.105, front: -0.2, tilt: -24 }, back: [12, 0, 0], neck: [14, 0, 0], shoulders: { up: 5 }, feet: { l: { at: [0.11, 0.62], toe: 6, knee: [0.12, 1, 0.3] }, r: { at: [0.12, 0.42], toe: 8, knee: [0.1, 1, 0.3] } }, arms: both({ at: [0.27, 0.045, -0.5], of: 'world', elbow: [0.7, 0.1, -1], palm: [0, -1, 0], point: [0.35, -0.05, -1], fingers: ['Easy', 0.92] }) },
  { id: 'pose-kneel', label: 'On one knee', group: 'Sitting', still: 0.6, look: 1, hips: { height: 0.5, front: -0.06 }, back: [5, 0, 0], neck: [0, 0, 0], feet: { l: { at: [0.12, 0.36], toe: 6 }, r: { at: [0.11, -0.45], toe: 0, heel: 70, knee: [0.05, -1, 0.25] } }, arms: { l: { at: [0.13, 0.11, 0.33], of: 'hips', elbow: [0.9, -0.2, -0.3], palm: [-0.05, -1, 0], point: [-0.25, -0.25, 1], fingers: RELAXED }, r: hang(0.25, 0.09, 0.02) } },
]

/** Poses that are moments of clips: clip id, second. */
export const MOMENTS: { id: string; label: string; group: StoredPose['group']; clip: string; at: number; still: number; look: number }[] = [
  { id: 'pose-arms-crossed', label: 'Arms crossed', group: 'Standing', clip: 'arms-folded', at: 0.4, still: 0.9, look: 1 },
  { id: 'pose-walk', label: 'Mid-step', group: 'Moving', clip: 'walk-relaxed', at: 0.05, still: 0, look: 0.7 },
  { id: 'pose-run', label: 'Running', group: 'Moving', clip: 'jog', at: 0.3, still: 0, look: 0.5 },
  { id: 'pose-jump', label: 'Jumping for joy', group: 'Moving', clip: 'victory-jump', at: 0.95, still: 0, look: 0.5 },
  { id: 'pose-dance', label: 'Dancing', group: 'Moving', clip: 'dance-reach', at: 1.8, still: 0, look: 0.6 },
  { id: 'pose-cross-legged', label: 'Cross-legged', group: 'Sitting', clip: 'meditate', at: 0, still: 0.6, look: 1 },
]

/** Fitting a hand takes a while and the idle needs the same one hundreds of times. */
const fitted = new Map<string, HandClip>()

export function buildPose(figure: Figure, hands: Pack<HandsData>, plan: Plan): Pose {
  const { rig } = figure
  const pose = restPose(rig)
  const { hips = {}, back = [0, 0, 0], neck = [0, 0, 0], head = [0, 0, 0], shoulders = {} } = plan
  const yaw = qAxis([0, 1, 0], (hips.turn ?? 0) * rad)
  const turned = (v: Vec3) => rotate(yaw, v)
  pose.q[0] = qMul(yaw, qMul(qAxis([0, 0, 1], -(hips.lean ?? 0) * rad), qAxis([1, 0, 0], (hips.tilt ?? 0) * rad)))
  ;(['spine_01', 'spine_02', 'spine_03'] as const).forEach((b, i) => bendTrunk(pose, b, back[0] * rad * [0.35, 0.35, 0.3][i], back[1] * rad * [0.2, 0.35, 0.45][i], back[2] * rad / 3))
  bendTrunk(pose, 'neck_01', neck[0] * rad, neck[1] * rad, neck[2] * rad)
  bendTrunk(pose, 'head', head[0] * rad - neck[0] * rad * 0.6, head[1] * rad, head[2] * rad)
  for (const s of SIDES) {
    const m = s === 'l' ? 1 : -1
    const c = BONE[`clavicle_${s}`]
    pose.q[c] = qMul(pose.q[c], qMul(qAxis([0, 0, 1], m * (shoulders.up ?? 0) * rad), qAxis([0, 1, 0], -m * (shoulders.front ?? 0) * rad)))
  }

  // feet first: they decide how high the hips are
  const ankles = {} as Record<Side, { p: Vec3; q: Quat; knee: Vec3 }>
  const span = (rig.thigh + rig.calf) * 0.9975
  let height = Infinity
  const shift = turned([hips.side ?? 0, 0, hips.front ?? 0])
  for (const s of SIDES) {
    const m = s === 'l' ? 1 : -1
    const f = plan.feet[s]
    const toe = qAxis([0, 1, 0], m * (f.toe ?? 0) * rad)
    // the rest rule already turns the frame with the foot, so the plan's angle replaces the body's own
    const frame = qBasis([1, 0, 0], [0, 0, 1], [0, -1, 0])
    const flat = qMul(yaw, qMul(toe, frame))
    const sole = qMul(flat, qAxis([1, 0, 0], (f.heel ?? 0) * rad))
    const ballHeight = rig.joints[`ball_${s}`][1] + (f.up ?? 0)
    // the weight of a standing body falls a little in front of the ankles
    const ball = turned([m * f.at[0], ballHeight, f.at[1] + (plan.group === 'Standing' ? 0.055 : 0)])
    const p = sub(ball, rotate(sole, rig.offset[BONE[`ball_${s}`]]))
    ankles[s] = { p, q: sole, knee: f.knee ? turned([m * f.knee[0], f.knee[1], f.knee[2]]) : unit(add(rotate(flat, [0, 1, 0]), turned([m * 0.05, 0, 0.6]))) }
    const joint = rotate(pose.q[0], sub(rig.joints[`thigh_${s}`], mul(add(rig.joints.thigh_l, rig.joints.thigh_r), 0.5)))
    const flatDistance = Math.hypot(shift[0] + joint[0] - p[0], shift[2] + joint[2] - p[2])
    height = Math.min(height, p[1] - joint[1] + Math.sqrt(Math.max(0, span * span - flatDistance ** 2)))
    if (f.heel) pose.q[BONE[`ball_${s}`]] = qMul(pose.q[BONE[`ball_${s}`]], qAxis([1, 0, 0], -f.heel * rad))
  }
  pose.hip = mul([shift[0], (hips.height ?? height) - (hips.drop ?? 0), shift[2]], 1 / rig.leg)

  const world = solvePose(rig, pose)
  for (const s of SIDES) {
    const leg = BONE[`thigh_${s}`]
    placeLimb(rig, world, pose, leg, ankles[s].p, ankles[s].knee)
    world.q[leg + 2] = ankles[s].q
    followChildren(rig, world, leg + 2, pose)
  }
  for (const s of SIDES) {
    const m = s === 'l' ? 1 : -1
    const arm = BONE[`upperarm_${s}`]
    const plan_ = plan.arms[s]
    const of = plan_.of ?? 'world'
    const chest = world.q[BONE.spine_03]
    const middle = mul(add(world.p[BONE.upperarm_l], world.p[BONE.upperarm_r]), 0.5)
    const frame: [Quat, Vec3] = of === 'chest' ? [chest, middle] : of === 'hips' ? [world.q[0], mul(add(world.p[BONE.thigh_l], world.p[BONE.thigh_r]), 0.5)] : of === 'head' ? [world.q[BONE.head], world.p[BONE.head]] : [yaw, [0, 0, 0]]
    const out = (v: Vec3): Vec3 => rotate(frame[0], [m * v[0], v[1], v[2]])
    const target = add(frame[1], out(plan_.at))
    placeLimb(rig, world, pose, arm, target, plan_.elbow ? out(plan_.elbow) : elbowPole(world, s, target))
    if (plan_.palm && plan_.point) {
      const y = unit(out(plan_.point))
      const z = across(out(plan_.palm), y)
      world.q[arm + 2] = qBasis(cross(y, z), y, z)
    }
    const [take, time] = plan_.fingers ?? RELAXED
    const clip = fitted.get(take + s) ?? fitHandClip(hands, figure, s, take)
    fitted.set(take + s, clip)
    const q = Array.from({ length: 16 }, (): Quat => [0, 0, 0, 1])
    sampleHand(clip, time, q)
    HAND_BONES[s].forEach((bone, j) => j && (pose.q[bone] = q[j]))
    followChildren(rig, world, arm + 2, pose)
  }
  const low = Math.min(lowest(figure, world, 'footL'), lowest(figure, world, 'footR'), lowest(figure, world, 'body'))
  if (Math.abs(low) > 0.03) console.log(`${plan.id}: lowest point at ${(low * 100).toFixed(1)} cm`)
  return toPose(rig, world)
}

/** Seconds of the idle, and of one round of its fingers. Three rounds make the loop close. */
const IDLE_SECONDS = 13.2
const FINGERS = 3.7

/**
 * Standing around: the weight wanders from one leg to the other and back, the chest and head balance it, the arms
 * lag behind. Written as a movement because the idles of the clip library are poses of game characters,
 * with bent knees and arms held wide.
 */
export function buildIdle(figure: Figure, hands: Pack<HandsData>): { frames: Pose[]; duration: number } {
  const count = 132
  const wave = (t: number, turns: number, late = 0) => Math.sin(2 * Math.PI * (t * turns - late))
  const frames = Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count
    // stays longer on each leg than it takes to change
    const raw = wave(t, 1) + 0.18 * wave(t, 3)
    const side = Math.tanh(1.5 * raw) / Math.tanh(1.5)
    const late = Math.tanh(1.5 * (wave(t, 1, 0.025) + 0.18 * wave(t, 3, 0.025))) / Math.tanh(1.5)
    const drift = 0.6 * wave(t, 2, 0.2) + 0.4 * wave(t, 3, 0.55)
    const fingers = (late_: number): [string, number] => ['Rest', (((t * 3 + late_) % 1) * FINGERS)]
    return buildPose(figure, hands, {
      id: 'idle', label: '', group: 'Standing',
      hips: { side: 0.006 + 0.03 * side, front: 0.004 * drift, lean: -3.2 * side, turn: -1.6 * side + 0.6 * drift, tilt: 0.5 * drift },
      back: [1 + 0.8 * drift, 1.8 * late - 0.8 * drift, 4.4 * late],
      neck: [3 - 0.8 * drift, 1.2 * drift - 0.5 * late, -1.6 * late],
      feet: { l: { at: [0.105, 0.02], toe: 9 }, r: { at: [0.12, 0.045], toe: 14 } },
      arms: {
        l: { ...hang(0.245 + 0.006 * late, 0.035 + 0.008 * wave(t, 1, 0.1)), fingers: fingers(0) },
        r: { ...hang(0.25 - 0.006 * late, 0.05 - 0.008 * wave(t, 1, 0.07)), fingers: fingers(0.4) },
      },
    })
  })
  frames[count] = frames[0]
  return { frames, duration: IDLE_SECONDS }
}

export const storePose = ({ hip, q }: Pose): Pick<StoredPose, 'hip' | 'q'> => ({ hip: hip.map((x) => +x.toFixed(4)), q: q.flatMap((r) => qUnit(r).map((x) => Math.round(x * 4095))) })
