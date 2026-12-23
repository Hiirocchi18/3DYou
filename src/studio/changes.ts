/** What differs between two versions of the document, in terms of the work it takes to show it. */
import type { AvatarSpec, OutfitItem } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'
import { qFromVector, qToVector } from '@/core/vec'
import { BONES, type Pose } from '@/body/skeleton'

export interface Shown {
  spec: AvatarSpec
  scan: Scan | null
}

export interface Changes {
  scan: boolean
  /** The body itself: everything worn follows. */
  shape: boolean
  /** Garments were added, removed or cut differently. */
  outfit: boolean
  look: boolean
  hair: boolean
  /** Another clip or pose. */
  clip: boolean
  /** Another version of the held pose. */
  pose: boolean
  speed: boolean
  playing: boolean
  hands: { l: boolean; r: boolean }
  adjust: boolean
  life: boolean
  scene: boolean
}

export function changesBetween(from: Shown | null, to: Shown): Changes {
  const b = to.spec
  const a = from?.spec
  const scan = from?.scan !== to.scan
  return {
    scan,
    shape: scan || a?.body !== b.body || a?.likeness !== b.likeness,
    outfit: scan || a?.outfit !== b.outfit,
    look: scan || a?.skin !== b.skin || a?.eyes !== b.eyes || a?.makeup !== b.makeup,
    hair: scan || a?.hair !== b.hair || a?.motion.physics !== b.motion.physics,
    clip: a?.motion.clip !== b.motion.clip || (scan && b.motion.clip === 'photo'),
    pose: b.motion.clip === 'pose' && a?.motion.clip === 'pose' && a.motion.adjust !== b.motion.adjust,
    speed: a?.motion.speed !== b.motion.speed,
    playing: a?.motion.playing !== b.motion.playing,
    hands: { l: a?.motion.hands.l !== b.motion.hands.l, r: a?.motion.hands.r !== b.motion.hands.r },
    adjust: a?.motion.adjust !== b.motion.adjust || a?.motion.clip !== b.motion.clip,
    life: a?.motion.breathing !== b.motion.breathing || a?.face.blink !== b.face.blink,
    scene: scan || a?.scene !== b.scene,
  }
}

/** Whether two outfits need the same cutting, so that only colours or cloth differ. */
export const sameCut = (a: readonly OutfitItem[], b: readonly OutfitItem[]): boolean =>
  a.length === b.length && a.every((x, i) => x.garment === b[i].garment && x.ease === b[i].ease && JSON.stringify(x.adjust) === JSON.stringify(b[i].adjust))

// --- poses made by hand ---

/**
 * A custom pose lives in MotionSpec.adjust while the clip is 'pose': the local rotation of every bone as a
 * rotation vector, and the place of the hips in leg lengths under this name.
 */
export const HIP = 'hip'

export function poseToAdjust(pose: Pose): Record<string, [number, number, number]> {
  const round = (v: number) => Math.round(v * 1e5) / 1e5
  const out: Record<string, [number, number, number]> = { [HIP]: pose.hip.map(round) as [number, number, number] }
  BONES.forEach((name, i) => {
    const v = qToVector(pose.q[i])
    if (Math.hypot(...v) > 1e-4) out[name] = v.map(round) as [number, number, number]
  })
  return out
}

export function adjustToPose(adjust: AvatarSpec['motion']['adjust']): Pose {
  return { hip: [...(adjust[HIP] ?? [0, 0, 0])], q: BONES.map((name) => (adjust[name] ? qFromVector(adjust[name]) : [0, 0, 0, 1])) }
}
