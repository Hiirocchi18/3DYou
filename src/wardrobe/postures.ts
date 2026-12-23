/** Poses for fitting checks and thumbnails. */
import type { Rig, WorldPose } from '@/body/skeleton'
import type { Vec3 } from '@/core/vec'
import { aimLimbs, type Aims } from './form'

const both = (aims: Record<string, Vec3>): Aims => Object.fromEntries(Object.entries(aims).flatMap(([bone, [x, y, z]]) => [[`${bone}_l`, [x, y, z]], [`${bone}_r`, [-x, y, z]]]))

const POSTURES: Record<string, Aims> = {
  rest: {},
  stand: both({ upperarm: [0.22, -1, -0.04], lowerarm: [0.12, -1, 0.18], thigh: [0.03, -1, 0.01], calf: [0.01, -1, -0.03] }),
  raise: both({ upperarm: [0.75, 1, 0], lowerarm: [0.25, 1, 0.1], thigh: [0.08, -1, 0], calf: [0.04, -1, -0.03] }),
  spread: both({ upperarm: [1, 0, 0], lowerarm: [1, 0, 0.05], thigh: [0.14, -1, 0], calf: [0.1, -1, -0.03] }),
  walk: {
    upperarm_l: [0.2, -1, -0.45], lowerarm_l: [0.1, -1, -0.05], upperarm_r: [-0.2, -1, 0.4], lowerarm_r: [-0.05, -0.6, 0.75],
    thigh_l: [0.03, -1, 0.48], calf_l: [0.02, -1, 0.1], thigh_r: [-0.03, -1, -0.28], calf_r: [-0.02, -0.8, -0.75], foot_r: [-0.05, -0.8, 0.5],
  },
  sit: both({ upperarm: [0.25, -1, 0.15], lowerarm: [-0.05, -0.35, 1], thigh: [0.15, -0.12, 1], calf: [0.02, -1, 0.05] }),
}

export const posture = (name: string, rig: Rig): WorldPose => aimLimbs(rig, POSTURES[name] ?? {})
