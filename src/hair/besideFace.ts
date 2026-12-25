/**
 * Where hair hangs that the photo shows beside the face. Its measured distance is a guess, and hair that is left too close to
 * the camera crosses throat and cheek as soon as the avatar turns.
 */
import { samplePlane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { Scene } from './fromPhoto'
import type { PhotoHair } from './photoView'
import { MARK } from './scalp'
import { POINTS } from './strands'

/** Metres of a step along a ray, and the most steps. */
const STEP = 0.005
const FAR = 44
/** Hair with the body closer behind it than this many metres lies on the body and stays there. */
const LIES = 0.045

/** Tells how far a point lies before the ear, in head sizes. Above the ear the border runs forward to the temple. */
function earLine({ head, input: { posed } }: Scene): (x: number, y: number, z: number) => number {
  const q: Vec3 = [0, 0, 0]
  head.place(posed[MARK.ear * 3], posed[MARK.ear * 3 + 1], posed[MARK.ear * 3 + 2], q)
  const ear = q[2]
  return (x, y, z) => {
    head.place(x, y, z, q)
    return q[1] > 0.45 ? 0 : q[2] - ear - 0.75 * smoothstep(0.02, 0.45, q[1])
  }
}

/** Metres of hair along the outline of the neck that count as hair behind it. */
const SLIVER = 0.03

/** Takes the distance of the hair in a view back to the ear wherever nothing is in the way. */
export function hangBack(scene: Scene, view: PhotoHair): void {
  const { size, camera, depth, edge, mask } = view
  const { field, head } = scene
  const over = earLine(scene)
  const q: Vec3 = [0, 0, 0]
  /** How far hair can go back along the ray through a pixel. */
  const wayOf = (x: number, y: number, d: number): number => {
    const [rx, ry] = [(x + 0.5 - camera.cx) / camera.focal, (camera.cy - y - 0.5) / camera.focal]
    let way = 0
    while (way < STEP * FAR) {
      const next = d + way + STEP
      if (field.at(rx * next, ry * next, -next) < 0.004) return way > LIES ? way : 0
      way += STEP
      if (over(rx * next, ry * next, -next) <= 0) return way
    }
    return way
  }
  const before = depth.data.slice()
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      if (edge.data[i] < -5) continue
      const d = before[i]
      const [px, py] = [((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d]
      if (over(px, py, -d) <= 0) continue
      let way = wayOf(x, y, d)
      head.place(px, py, -d, q)
      if (!way && q[1] < -0.4 && q[1] > -1.9 && Math.abs(q[0]) > 0.15) {
        // the neck of the avatar is not exactly as wide as in the photo: a sliver of hair on its rim hangs behind it
        const out = Math.sign(q[0] * head.axes[0][0]) || 1
        const pixel = d / camera.focal
        const most = Math.ceil(SLIVER / pixel)
        let inward = 0
        while (inward < most && (mask.data[i - out * inward] ?? 0) > 0.4) inward++
        for (let k = 1; k + inward < most && !way; k++) way = wayOf(x + out * k, y, d)
      }
      depth.data[i] = d + way
    }
}

/** Height over the ear, in half heights of the skull, up to which roots before it belong to the sideburn and not to the temple. */
const SIDEBURN = 0.12
/** Metres from the root on which hair falls before it has gone back to the ear. */
const DRAPE = [0.012, 0.075] as const

/** Whether a root lies in front of the ear on the side of the head that is turned away from the camera. */
export function beforeEar({ head, input, views }: Scene, p: Vec3): boolean {
  const { posed } = input
  const q: Vec3 = [0, 0, 0]
  const px = [0, 0]
  head.place(posed[MARK.ear * 3], posed[MARK.ear * 3 + 1], posed[MARK.ear * 3 + 2], q)
  const [, height, ear] = q
  head.place(p[0], p[1], p[2], q)
  if (q[1] > height + SIDEBURN || q[2] < ear + 0.12) return false
  const d = views[0].project(p[0], p[1], p[2], px)
  const front = views[0].nearest(views[0].front, px[0], px[1])
  return front > 0 && front < d - 0.012
}

/**
 * Hair that the photo shows beside the face may lie anywhere along its ray, and hair on the hidden cheek is a guess. Left
 * there it would cross the face when the avatar turns, so both go back to where long hair hangs, at the ear. What the photo
 * shows in front of the face stays.
 */
export function besideFace({ head, field, input, views }: Scene, positions: Float32Array): void {
  const { posed } = input
  const { axes, skull } = head
  const [q, p]: Vec3[] = [[0, 0, 0], [0, 0, 0]]
  const px = [0, 0]
  head.place(posed[MARK.ear * 3], posed[MARK.ear * 3 + 1], posed[MARK.ear * 3 + 2], q)
  const ear = q[2]
  /** The side of the head that is turned away from the camera. */
  const averted = axes[0][2] > 0 ? -1 : 1
  const move = new Float32Array(POINTS * 3)
  // from the temple down the border runs to the ear
  const beyond = () => (q[1] > 0.45 ? 0 : q[2] - ear - 0.75 * smoothstep(0.02, 0.45, q[1]))
  for (let o = 0; o < positions.length; o += POINTS * 3) {
    let any = false
    move.fill(0)
    let along = Math.hypot(positions[o + 3] - positions[o], positions[o + 4] - positions[o + 1], positions[o + 5] - positions[o + 2])
    for (let i = 2; i < POINTS; i++) {
      const a = o + i * 3
      const [x, y, z] = [positions[a], positions[a + 1], positions[a + 2]]
      along += Math.hypot(x - positions[a - 3], y - positions[a - 2], z - positions[a - 1])
      head.place(x, y, z, q)
      const over = beyond()
      if (over <= 0) continue
      const d = views[0].project(x, y, z, px)
      const front = views[0].covers(px[0], px[1]) ? views[0].nearest(views[0].front, px[0], px[1]) : 0
      const hidden = front > 0 && samplePlane(views[0].mask, px[0], px[1]) < 0.5 && d > front + 0.004
      for (let c = 0; c < 3; c++) p[c] = positions[a + c]
      const fall = smoothstep(DRAPE[0], DRAPE[1], along)
      if (hidden) {
        // it falls on its way back, like the hair of the other temple. Sent back at once it would run level over bare skin
        const back = over * skull.radii[2] * fall
        for (let c = 0; c < 3; c++) p[c] -= axes[2][c] * back
        // around the neck to its back, the shortest way out would lead to the throat again
        const side = Math.abs(q[0]) > 0.35 ? Math.sign(q[0]) : averted
        for (let step = 0; step < 45 && field.at(p[0], p[1], p[2]) < 0.005; step++) for (let c = 0; c < 3; c++) p[c] += (axes[0][c] * side * 0.8 - axes[2][c] * 0.6) * 0.004
      } else {
        const far = Math.hypot(x, y, z)
        for (let step = 1; step <= 44; step++) {
          const k = 1 + (step * 0.005) / far
          if (field.at(x * k, y * k, z * k) < 0.002) break
          p[0] = x * k
          p[1] = y * k
          p[2] = z * k
          head.place(p[0], p[1], p[2], q)
          if (beyond() <= 0) break
        }
        // near its root it cannot leave the skin, or it would stand out from the temple like a spike
        for (let c = 0; c < 3; c++) p[c] = positions[a + c] + (p[c] - positions[a + c]) * fall
      }
      for (let c = 0; c < 3; c++) move[i * 3 + c] = p[c] - positions[a + c]
      any = true
    }
    if (!any) continue
    for (let round = 0; round < 3; round++) for (let i = 3; i < POINTS * 3; i++) move[i] = (move[i - 3] + 2 * move[i] + move[i + 3 < POINTS * 3 ? i + 3 : i]) / 4
    for (let i = 3; i < POINTS * 3; i++) positions[o + i] += move[i]
  }
}

