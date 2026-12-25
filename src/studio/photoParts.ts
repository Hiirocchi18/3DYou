/** Where a person's own hair and clothes are in the photo, for the pictures on their cards. */
import { Quaternion, Vector3 } from 'three/webgpu'
import type { GarmentSlot, Scan } from '@/avatar/types'
import { BONE, BONE_COUNT, solvePose, type Rig } from '@/body/skeleton'

export type PhotoPart = GarmentSlot | 'hair' | 'beard' | 'brows' | 'wrist-l' | 'wrist-r' | 'gloves'

/** A square of the photo, in its pixels. */
export interface PhotoSquare {
  x: number
  y: number
  size: number
}

const BOTH = (...names: string[]) => names.flatMap((n) => [`${n}_l`, `${n}_r`])
const FACE = ['head']
/** The joints each part lies between, and what it reaches beyond them, in metres. */
const PARTS: Record<PhotoPart, { joints: string[]; beyond: number; up?: number }> = {
  hair: { joints: FACE, beyond: 0.16, up: 0.14 },
  hat: { joints: FACE, beyond: 0.17, up: 0.14 },
  glasses: { joints: FACE, beyond: 0.09, up: 0.07 },
  brows: { joints: FACE, beyond: 0.08, up: 0.1 },
  beard: { joints: FACE, beyond: 0.1, up: 0 },
  'wrist-l': { joints: ['hand_l'], beyond: 0.09 },
  'wrist-r': { joints: ['hand_r'], beyond: 0.09 },
  gloves: { joints: BOTH('hand', 'middle_01'), beyond: 0.1 },
  accessory: { joints: ['head', 'spine_03'], beyond: 0.1 },
  top: { joints: ['neck_01', 'pelvis', ...BOTH('upperarm')], beyond: 0.08 },
  outer: { joints: ['neck_01', 'pelvis', ...BOTH('upperarm')], beyond: 0.08 },
  dress: { joints: ['neck_01', ...BOTH('upperarm', 'calf')], beyond: 0.08 },
  bottom: { joints: BOTH('thigh', 'foot'), beyond: 0.06 },
  shoes: { joints: BOTH('foot', 'ball'), beyond: 0.08 },
  socks: { joints: BOTH('foot', 'ball'), beyond: 0.1 },
}

/** The part of the photo that a garment of it is on. Things on the arms say so in their id ("photo:wrist-l"). */
export function partOf(garment: string, slot: GarmentSlot): PhotoPart {
  const name = garment.replace('photo:', '')
  return name === 'wrist-l' || name === 'wrist-r' || name === 'gloves' ? name : slot
}

/** The square around one part of the person, from the pose and the camera of the photo. Null without them. */
export function photoPart(scan: Pick<Scan, 'camera' | 'pose'> & { photo: { width: number; height: number } }, rig: Rig, part: PhotoPart): PhotoSquare | null {
  const { camera, pose, photo } = scan
  if (pose.q.length !== BONE_COUNT) return null
  const { p } = solvePose(rig, pose)
  const { joints, beyond, up = 0 } = PARTS[part]
  const eye = new Vector3(...camera.position)
  const back = new Quaternion(...camera.rotation).invert()
  const at = new Vector3()
  let [left, top, right, low] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const name of joints) {
    const [x, y, z] = p[BONE[name]]
    at.set(x, y + up, z).sub(eye).applyQuaternion(back)
    if (at.z > -0.1) return null
    const scale = camera.focal / -at.z
    const [u, v, r] = [camera.cx + at.x * scale, camera.cy - at.y * scale, beyond * scale]
    left = Math.min(left, u - r)
    right = Math.max(right, u + r)
    top = Math.min(top, v - r)
    low = Math.max(low, v + r)
  }
  // the camera counts in the pixels it was measured with, the photo may have been kept smaller
  const k = photo.width / camera.width
  const size = Math.min(photo.width, photo.height, Math.max(right - left, low - top) * k)
  if (!(size > 8)) return null
  const inside = (middle: number, most: number) => Math.min(most - size, Math.max(0, middle * k - size / 2))
  return { x: inside((left + right) / 2, photo.width), y: inside((top + low) / 2, photo.height), size }
}
