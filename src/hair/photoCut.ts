/** What the photo tells about the cut as a whole: how long the hair is and where it hangs. */
import type { Vec3 } from '@/core/vec'
import type { Scene } from './fromPhoto'

export interface Cut {
  /** Hair hangs below the jaw somewhere. */
  long: boolean
  /** Height in camera space at which hidden long hair ends. */
  end: number
  /** Whether long hair lies in front of the shoulder, on the avatar's left (+x) and right. */
  ahead: { left: boolean; right: boolean }
  fringe: number
  /** Metres by which the ends of long hair differ. */
  ragged: number
}

export function readCut(scene: Scene): Cut {
  const { views, head, field, input } = scene
  const joints = input.model.joints(input.posed)
  const q: Vec3 = [0, 0, 0]
  const lows: number[] = []
  const ahead = { left: 0, right: 0 }
  let hidden = 0
  let edges = 0
  let forehead = 0
  let covered = 0
  views.forEach((view, k) => {
    const { size, camera, mask, depth, front } = view
    const cell = (joints.head[2] / camera.focal) ** 2
    for (let y = 0; y < size - 3; y++)
      for (let x = 0; x < size; x++) {
        const i = y * size + x
        const m = mask.data[i]
        const d = m > 0.5 ? depth.data[i] : front.data[i]
        if (d <= 0) continue
        const p = [((x + 0.5 - camera.cx) / camera.focal) * d, ((camera.cy - y - 0.5) / camera.focal) * d, -d]
        if (k === 0) {
          const l = head.place(p[0], p[1], p[2], q)
          if (l < 1.5 && q[2] / l > 0.6 && Math.abs(q[0] / l) < 0.45 && q[1] / l > 0.22 && q[1] / l < 0.5) {
            forehead++
            covered += m
          }
        }
        if (m < 0.5) continue
        // the body view only counts below the head view
        if (k === 1 && views[0].project(p[0], p[1], p[2], q) && views[0].covers(q[0], q[1])) continue
        if (p[1] < joints.head[1] - 0.05) {
          lows.push(p[1])
          if (p[1] < joints.neck_01[1] + 0.03 && field.at(p[0], p[1], p[2]) < 0.09 && p[2] > joints.neck_01[2] - 0.02) ahead[p[0] > joints.neck_01[0] ? 'left' : 'right'] += cell
          const under = i + size * 3
          if (mask.data[under] < 0.3) {
            edges++
            if (front.data[under] > 0 && front.data[under] < d - 0.02) hidden++
          }
        }
      }
  })
  lows.sort((a, b) => a - b)
  const long = lows.length > 250
  // a lock that shows beside the waist is small, but nothing hangs that low by mistake: specks are gone already
  const lowest = long ? lows[Math.min(8, Math.floor(lows.length * 0.03))] : 0
  // hair that disappears behind the shoulders and is not seen again ends somewhere on the back
  const behind = edges > 0 && hidden / edges > 0.35 && lowest > joints.neck_01[1] - 0.12
  return {
    long,
    end: lowest - (behind ? 0.08 : 0),
    ahead: { left: ahead.left > 0.0012, right: ahead.right > 0.0012 },
    fringe: forehead ? covered / forehead : 0,
    ragged: 0.08,
  }
}
