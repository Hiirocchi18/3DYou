/** What is drawn over the photo while it is being measured. Every place is a share of the photo's width and height. */
import type { Rig, WorldPose } from '@/body/skeleton'
import { BONE } from '@/body/skeleton'
import { resizePlane, type Plane } from '@/core/image'
import type { PhotoCamera } from '@/core/raster'
import { dist, type Vec3 } from '@/core/vec'
import type { PosePoint, Reading } from '@/photo/types'
import type { ScanMarks } from '.'

export type Tape = ScanMarks['tapes'][number]

/** Closed line around the largest patch above one half, as grid points, walking along pixel edges. */
export function contourOf(mask: Plane): [number, number][] {
  const { width: w, height: h, data } = mask
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[y * w + x] > 0.5
  const seen = new Uint8Array((w + 1) * (h + 1))
  let best: [number, number][] = []
  let most = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // the left edge of a pixel starts a walk with the inside on the right hand
      if (!on(x, y) || on(x - 1, y) || seen[y * (w + 1) + x]) continue
      const line: [number, number][] = []
      let [px, py, dx, dy] = [x, y + 1, 0, -1]
      let area = 0
      do {
        if (dy === -1) seen[(py - 1) * (w + 1) + px] = 1
        line.push([px, py])
        area += px * dy - py * dx
        px += dx
        py += dy
        // pixels ahead to the left and to the right of the walk
        const left = on(px + (dx + dy - 1) / 2, py + (dy - dx - 1) / 2)
        const right = on(px + (dx - dy - 1) / 2, py + (dy + dx - 1) / 2)
        if (left) [dx, dy] = [dy, -dx]
        else if (!right) [dx, dy] = [-dy, dx]
      } while (px !== x || py !== y + 1 || dx !== 0 || dy !== -1)
      if (Math.abs(area) > most) [most, best] = [Math.abs(area), line]
    }
  return best
}

/** Rounds the steps between pixels and keeps about `count` points. */
function smoothed(line: [number, number][], count: number): [number, number][] {
  const n = line.length
  const reach = 3
  const every = Math.max(1, Math.floor(n / count))
  const out: [number, number][] = []
  for (let i = 0; i < n; i += every) {
    let x = 0
    let y = 0
    for (let k = -reach; k <= reach; k++) {
      const p = line[(i + k + n * reach) % n]
      x += p[0] / (2 * reach + 1)
      y += p[1] / (2 * reach + 1)
    }
    out.push([x, y])
  }
  return out
}

/** Outline, face and hands, as soon as the networks have found them. */
export function marksOf(reading: Reading): Pick<ScanMarks, 'outline' | 'face' | 'hands' | 'tapes'> {
  const { width, height, body, face, hands, pose } = reading
  const share = (points: Float32Array, count: number) => Float32Array.from({ length: count * 2 }, (_, i) => (i % 2 ? points[(i >> 1) * 3 + 1] / height : points[(i >> 1) * 3] / width))
  const grid = 256
  const line = smoothed(contourOf(resizePlane(body.matte, grid, grid)), 240)
  const outline = new Float32Array(line.length * 2)
  line.forEach(([x, y], i) => {
    outline[i * 2] = ((x / grid) * 2 * body.crop.half + body.crop.cx - body.crop.half) / width
    outline[i * 2 + 1] = ((y / grid) * 2 * body.crop.half + body.crop.cy - body.crop.half) / height
  })
  return {
    outline: line.length > 8 ? outline : null,
    face: face ? share(face.points, 468) : null,
    hands: [hands.l, hands.r].flatMap((h) => (h ? [share(h, 21)] : [])),
    tapes: tapesFrom(reading.pose, outline, width, height).map((points, i) => ({ id: (['height', 'shoulders', 'arm', 'leg'] as const)[i], points, metres: null })).filter((_, i) => i !== 2 || pose[15].visibility > 0.5 || pose[16].visibility > 0.5),
  }
}

/** Places for the tapes from the pose alone. The numbers follow once the body is known. */
function tapesFrom(pose: PosePoint[], outline: Float32Array, width: number, height: number): Float32Array[] {
  let [top, low, right] = [1, 0, 0]
  for (let i = 0; i < outline.length; i += 2) {
    top = Math.min(top, outline[i + 1])
    low = Math.max(low, outline[i + 1])
    right = Math.max(right, outline[i])
  }
  const side = Math.min(0.97, right + 0.035)
  const line = (...ids: number[]) => Float32Array.from(ids.flatMap((id) => [pose[id].x / width, pose[id].y / height]))
  // the limb that the camera sees better
  const better = (a: number, b: number) => pose[a].visibility >= pose[b].visibility
  return [Float32Array.of(side, top, side, low), line(12, 11), better(15, 16) ? line(11, 13, 15) : line(12, 14, 16), better(27, 28) ? line(23, 25, 27) : line(24, 26, 28)]
}

/** The same tapes with their lengths, laid along the bones of the fitted body. */
export function measuredTapes(tapes: Tape[], rig: Rig, world: WorldPose, camera: PhotoCamera, lengths: { height: number; shoulders: number }): Tape[] {
  const place = ([x, y, z]: Vec3) => [(camera.cx - (camera.focal * x) / z) / camera.width, (camera.cy + (camera.focal * y) / z) / camera.height]
  const at = (bone: string) => world.p[BONE[bone]]
  const sideOf = (t: Tape, bones: [string, string]) => {
    // which of the two limbs was marked before
    const far = bones.map((b) => Math.hypot(place(at(b))[0] - t.points[t.points.length - 2], place(at(b))[1] - t.points[t.points.length - 1]))
    return far[0] <= far[1] ? 'l' : 'r'
  }
  return tapes.map((t) => {
    if (t.id === 'height') return { ...t, metres: lengths.height }
    if (t.id === 'shoulders') return { ...t, points: Float32Array.from(['upperarm_r', 'neck_01', 'upperarm_l'].flatMap((b) => place(at(b)))), metres: lengths.shoulders }
    const s = sideOf(t, t.id === 'arm' ? ['hand_l', 'hand_r'] : ['foot_l', 'foot_r'])
    const bones = (t.id === 'arm' ? ['upperarm', 'lowerarm', 'hand'] : ['thigh', 'calf', 'foot']).map((b) => `${b}_${s}`)
    const joints = bones.map((b) => rig.joints[b])
    return { ...t, points: Float32Array.from(bones.flatMap((b) => place(at(b)))), metres: dist(joints[0], joints[1]) + dist(joints[1], joints[2]) }
  })
}
