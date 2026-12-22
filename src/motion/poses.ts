/** Still poses for pictures. Made by tools/lib/motion/poses.ts, a few taken from moments of library clips. */
import { BONE_COUNT, type Pose, type Rig } from '@/body/skeleton'
import { qUnit, type Quat, type Vec3 } from '@/core/vec'
import type { Figure } from './figure'
import { copyPose } from './fk'
import { AVERAGE, MANNEQUIN } from './library'
import stored from './poses.json'
import { newSolved, Solver } from './solve'
import { scaleFigure } from './figure'

export interface StoredPose {
  id: string
  label: string
  group: 'Standing' | 'Moving' | 'Sitting'
  /** The figure it was made for. */
  made: 'mannequin' | 'average'
  still: number
  look: number
  eyes?: 'closed'
  hip: number[]
  /** 52 rotations times 4095. */
  q: number[]
}
export interface PoseInfo extends Pick<StoredPose, 'id' | 'label' | 'group'> {
  id: string
}
export interface StillPose extends Omit<StoredPose, 'hip' | 'q'> {
  pose: Pose
}

const list = stored as StoredPose[]
export const POSES: PoseInfo[] = list.map(({ id, label, group }) => ({ id, label, group }))

const ready = new Map<string, StillPose>()

export function findPose(id: string): StillPose | null {
  const known = ready.get(id)
  if (known) return known
  const found = list.find((p) => p.id === id)
  if (!found) return null
  const { hip, q, ...info } = found
  const pose: Pose = { hip: hip as Vec3, q: Array.from({ length: BONE_COUNT }, (_, i) => qUnit(q.slice(i * 4, i * 4 + 4) as Quat)) }
  const still = { ...info, pose }
  ready.set(id, still)
  return still
}

/** A still pose rebuilt on a body, as a starting point for editing. */
export function poseFor(id: string, body: Rig | Figure): Pose | null {
  const found = findPose(id)
  if (!found) return null
  const figure = 'rig' in body ? body : scaleFigure(AVERAGE, body)
  return copyPose(new Solver().solve(figure, found.made === 'mannequin' ? MANNEQUIN : AVERAGE, found.pose, 0, newSolved()).pose)
}
