/**
 * Hair keeps the outline of the photo. On its way to rest a strand is laid over shoulders that stand differently there, and
 * back in the pose of the photo it may come out where the photo shows skin, clothes or the sky: a few hairs without any
 * neighbours, which look like dots around the avatar. Here every strand is posed once more and looked at with the photo's
 * camera. What comes out goes back into the hair or behind the body, and what cannot is cut off there.
 */
import type { Strands } from '@/avatar/types'
import { samplePlane, type Plane } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { triangulate } from '@/core/mesh'
import { projectPoints, renderDepth } from '@/core/raster'
import type { Scene } from './fromPhoto'
import { signedDistance, type PhotoHair } from './photoView'
import { onScalp } from './scalp'
import { ON_TOP, poseStrands, restStrands, type HairLevels } from './skin'
import { POINTS, shorten } from './strands'

/** Metres that hair may come out, and most that it is moved. */
const OUT = 0.003
const MOST = 0.018
/** Shortest piece of a strand that is worth keeping, in metres. It still covers the scalp. */
const LEAST = 0.015

interface Sight {
  view: PhotoHair
  /** One over the distance to the avatar's own body, 0 beside it. */
  body: Plane
  /** Pixels to where neither hair nor the body is, positive inside. */
  cover: Plane
}

function sightsOf(scene: Scene): Sight[] {
  let known = seen.get(scene)
  if (known) return known
  const triangles = triangulate(scene.input.model.quads)
  known = scene.views.map((view): Sight => {
    const body = renderDepth(projectPoints(view.camera, scene.input.posed), triangles, view.size, view.size).inverse
    return { view, body, cover: signedDistance({ ...body, data: body.data.map((v, i) => (v > 0 ? 1 : view.mask.data[i])) }) }
  })
  seen.set(scene, known)
  return known
}
const seen = new WeakMap<Scene, Sight[]>()

/** Metres from the hair of the photo within which the hair behind the body is worth showing. */
const BESIDE = 0.03

/**
 * Pixels of each view that hair has to cover: those where the photo shows hair, and those beside it where the photo shows a shoulder or
 * a cheek that the avatar does not have there. Without the second the sky would show between hair and shoulder.
 */
export const hairNeeded = (scene: Scene): Plane[] =>
  sightsOf(scene).map(({ view, body }) => {
    const { mask, edge, front, bare, camera } = view
    return { ...mask, data: mask.data.map((m, i) => ((m > 0.7 && edge.data[i] >= 1) || (body.data[i] <= 0 && bare.data[i] > 0.5 && front.data[i] > 0 && (-edge.data[i] * front.data[i]) / camera.focal < BESIDE) ? 1 : 0)) }
  })

/** Looks at points of posed hair with the camera of the photo. */
class Lookout {
  private readonly sights: Sight[]
  readonly px = [0, 0]
  /** View and distance along its axis of the last point. */
  at: Sight
  d = 0

  constructor(scene: Scene) {
    this.sights = sightsOf(scene)
    this.at = this.sights[0]
  }

  /** Metres that a point is outside the hair of the photo where the camera sees it, 0 when it is fine. */
  outside(x: number, y: number, z: number, near: number): number {
    const { px } = this
    for (const sight of this.sights) {
      const { view, body } = sight
      const d = (this.d = view.project(x, y, z, px))
      if (!view.covers(px[0], px[1])) continue
      this.at = sight
      if (samplePlane(view.mask, px[0], px[1]) > 0.3) return 0
      const out = -samplePlane(view.edge, px[0], px[1]) * (d / view.camera.focal)
      if (out < OUT) return 0
      const skin = view.nearest(body, px[0], px[1])
      if (skin > 0 && d - near > 1 / skin + 0.002) return 0
      const front = view.nearest(view.front, px[0], px[1])
      // where the avatar's shoulder is lower than that of the photo hair fills the space behind it, but only next to hair that the photo
      // shows: further away nobody can see that there is any, and all of it may hang on the other side
      const dressed = view.nearest(view.bare, px[0], px[1]) < 0.5
      return front > 0 && (skin <= 0 ? out < (dressed ? BESIDE / 3 : BESIDE) : dressed) && d - near > front + 0.002 ? 0 : out
    }
    return 0
  }
}

/** Metres that hair may be outside in the end. */
const STRAY = 0.005

/**
 * Later steps lay strands on the body once more, so a few come out again. Now the first place outside ends them, however they go
 * on: single hairs beside the head look like dots. Returns those of `kept` that are still worth having.
 */
export function cutStrays(scene: Scene, hair: Pick<Strands, 'positions'>, levels: HairLevels, kept: Set<number>): Set<number> {
  const { positions } = hair
  const { matrices } = scene.input
  const eye = new Lookout(scene)
  const shown = poseStrands(levels, positions, POINTS, matrices)
  const row = POINTS * 3
  const q: Vec3 = [0, 0, 0]
  const left = new Set<number>()
  for (const s of kept) {
    const o = s * row
    let along = 0
    let end = POINTS - 1
    for (let i = 1; i < POINTS && end === POINTS - 1; i++) {
      const a = o + i * 3
      along += Math.hypot(positions[a] - positions[a - 3], positions[a + 1] - positions[a - 2], positions[a + 2] - positions[a - 1])
      const [x, y, z] = [shown[a], shown[a + 1], shown[a + 2]]
      const near = ON_TOP * smoothstep(0.05, 0.2, along) * smoothstep(levels.head, levels.neck, positions[a + 1])
      // where the head is a little wider than in the photo its hair stays
      if (eye.outside(x, y, z, near) > STRAY && !(positions[a + 1] > levels.head && onScalp(scene.head, scene.field, x, y, z, q))) end = i - 0.8
    }
    if (end < POINTS - 1) {
      if (along < LEAST) continue
      const own = shown.slice(o, o + row)
      shorten(own, POINTS, end / (POINTS - 1))
      positions.set(restStrands(levels, own, POINTS, matrices), o)
    }
    left.add(s)
  }
  return left
}

/** Changes `hair` (at rest) in place and returns the strands to keep, in their order. */
export function keepOutline(scene: Scene, hair: Pick<Strands, 'count' | 'positions'>, levels: HairLevels): number[] {
  const { positions, count } = hair
  const { matrices } = scene.input
  const eye = new Lookout(scene)
  const { px } = eye
  const shown = poseStrands(levels, positions, POINTS, matrices)
  const row = POINTS * 3
  const move = new Float32Array(row)
  /** Towards the inside of a signed distance. Returns false where it has no direction. */
  const inwards = (plane: Plane, i: number, far: number): boolean => {
    const [x, y] = px
    const gx = samplePlane(plane, x + 2, y) - samplePlane(plane, x - 2, y)
    const gy = samplePlane(plane, x, y - 2) - samplePlane(plane, x, y + 2)
    const l = Math.hypot(gx, gy)
    if (l < 1) return false
    move[i * 3] = (gx / l) * far
    move[i * 3 + 1] = (gy / l) * far
    return true
  }
  const kept: number[] = []
  for (let s = 0; s < count; s++) {
    const o = s * row
    let any = false
    let along = 0
    const nearer = (i: number) => ON_TOP * smoothstep(0.05, 0.2, along) * smoothstep(levels.head, levels.neck, positions[o + i * 3 + 1])
    const reach = (i: number) => (along += Math.hypot(positions[o + i * 3] - positions[o + i * 3 - 3], positions[o + i * 3 + 1] - positions[o + i * 3 - 2], positions[o + i * 3 + 2] - positions[o + i * 3 - 1]))
    move.fill(0)
    for (let i = 1; i < POINTS; i++) {
      const a = o + i * 3
      reach(i)
      if (positions[a + 1] > levels.head) continue
      const near = nearer(i)
      const [x, y, z] = [shown[a], shown[a + 1], shown[a + 2]]
      const out = eye.outside(x, y, z, near)
      if (!out) continue
      any = true
      const { at, d } = eye
      const pixel = d / at.view.camera.focal
      const past = -samplePlane(at.cover, px[0], px[1]) * pixel + 0.002
      // behind the shoulder is often nearer than back into the hair
      if (past > 0.002 && past < Math.min(out, MOST) && inwards(at.cover, i, past)) {
        const { view, body } = at
        const u = px[0] + move[i * 3] / pixel
        const v = px[1] - move[i * 3 + 1] / pixel
        if (d - near > 1 / view.nearest(body, u, v) + 0.002) continue
      }
      if (out > MOST || !inwards(at.view.edge, i, out)) move[i * 3] = move[i * 3 + 1] = 0
    }
    if (!any) {
      kept.push(s)
      continue
    }
    for (let round = 0; round < 3; round++) for (let i = 3; i < row; i++) move[i] = (move[i - 3] + 2 * move[i] + move[i + 3 < row ? i + 3 : i]) / 4
    // only an end that stays outside is cut: most strands that leave the hair come back into it further down
    let last = 0
    along = 0
    for (let i = 1; i < POINTS; i++) {
      const a = o + i * 3
      for (let c = 0; c < 3; c++) shown[a + c] += move[i * 3 + c]
      reach(i)
      if (positions[a + 1] > levels.head || eye.outside(shown[a], shown[a + 1], shown[a + 2], nearer(i)) <= OUT * 1.5) last = i
    }
    const free = Math.min(1, (last + 0.3) / (POINTS - 1))
    if (free * along < LEAST) continue
    const own = shown.slice(o, o + row)
    shorten(own, POINTS, free)
    positions.set(restStrands(levels, own, POINTS, matrices), o)
    kept.push(s)
  }
  return kept
}
