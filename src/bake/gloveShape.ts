/** The leather of a glove: the skin of a hand without its nails and wrinkles, a little further out, laid flat piece by piece. */
import { SKIN_VERTS } from '@/body/BodyModel'
import { BONES, SIDES, TWISTS, type Joints, type Side } from '@/body/skeleton'
import type { RenderSurface } from '@/body/surface'
import { buildAdjacency, smoothValues, vertexNormals } from '@/core/mesh'
import { dot, sub, unit, type Vec3 } from '@/core/vec'

/** Between skin and the outside of the glove, in metres. */
const THICK = 0.0014
/** Rounds of smoothing that take away nails and creases, but not the shape of the fingers. */
const ROUNDS = 7
/** The sheet goes on this far beyond the place where the picture ends the glove. */
export const SPARE = 0.02
/** Size of a texel in metres, width of the picture, and texels between its pieces. */
const TEXEL = 0.0006
const WIDE = 1024
const GAP = 6

export interface GloveSheet {
  side: Side
  /** The points of the render surface behind the corners of the mesh. */
  points: Uint32Array
  /** Triangles of corners. */
  triangles: Uint32Array
  /** Places in the common picture, in texels from its top left corner. */
  texels: Float32Array
  /** Places at rest. */
  rest: Float32Array
  /** Distance of every corner from the wrist towards the elbow, in metres. Negative on the hand. */
  up: Float32Array
}

const HAND = /^(hand|thumb|index|middle|ring|pinky|lowerarm)/

/** Both gloves and the height of the picture that holds them. `rest` is the skin at rest, `length` how far they go up the arm. */
export function gloveSheets(surface: RenderSurface, rest: ArrayLike<number>, joints: Joints, length: Record<Side, number>): { sheets: GloveSheet[]; width: number; height: number } {
  const smooth = surface.points(Array.from({ length: SKIN_VERTS * 3 }, (_, i) => rest[i]))
  const names = [...BONES, ...TWISTS.map(([name]) => name)]
  const shelf = { x: GAP, y: GAP, tall: 0 }
  const sheets = SIDES.map((side) => {
    const [elbow, wrist] = [joints[`lowerarm_${side}`], joints[`hand_${side}`]]
    const axis = unit(sub(elbow, wrist))
    const { skin, tris, pointOf, pointTris } = surface
    const upOf = (p: number) => dot(sub([smooth[p * 3], smooth[p * 3 + 1], smooth[p * 3 + 2]], wrist), axis)
    const mine = new Set(names.flatMap((name, i) => (HAND.test(name) && name.endsWith(`_${side}`) ? [i] : [])))
    const on = (p: number) => {
      let share = 0
      for (let k = 0; k < 4; k++) if (mine.has(skin.bones[p * 4 + k])) share += skin.weights[p * 4 + k]
      return share > 0.5 && upOf(p) < length[side] + SPARE
    }
    // all of it as one closed skin first, so that nothing opens at the seams of the layout
    const own: number[] = []
    for (let t = 0; t < tris.length; t += 3) if (on(pointTris[t]) && on(pointTris[t + 1]) && on(pointTris[t + 2])) own.push(t)
    const outside = liftOf(own.flatMap((t) => [pointTris[t], pointTris[t + 1], pointTris[t + 2]]), smooth)

    const corner = new Map<number, number>()
    const triangles = Uint32Array.from(own.flatMap((t) => [tris[t], tris[t + 1], tris[t + 2]]), (c) => {
      let i = corner.get(c)
      if (i === undefined) corner.set(c, (i = corner.size))
      return i
    })
    const corners = [...corner.keys()]
    const points = Uint32Array.from(corners, (c) => pointOf[c])
    const places = Float32Array.from({ length: points.length * 3 }, (_, i) => outside.get(points[(i / 3) | 0])![i % 3])
    const uv = Float32Array.from({ length: corners.length * 2 }, (_, i) => (i % 2 ? 1 - surface.uvs[corners[i >> 1] * 2 + 1] : surface.uvs[corners[i >> 1] * 2]))
    return { side, points, triangles, texels: packed(uv, triangles, places, shelf), rest: places, up: Float32Array.from(points, upOf) }
  })
  return { sheets, width: WIDE, height: Math.ceil((shelf.y + shelf.tall + GAP) / 4) * 4 }
}

/** Smoothed and lifted places by point. */
function liftOf(tris: number[], smooth: Float32Array): Map<number, Vec3> {
  const number = new Map<number, number>()
  const indices = Uint32Array.from(tris, (p) => {
    let i = number.get(p)
    if (i === undefined) number.set(p, (i = number.size))
    return i
  })
  const list = [...number.keys()]
  const places = Float32Array.from({ length: list.length * 3 }, (_, i) => smooth[list[(i / 3) | 0] * 3 + (i % 3)])
  const adjacency = buildAdjacency(indices, list.length)
  // there and back again, or fingers would get thin
  for (let round = 0; round < ROUNDS; round++) {
    smoothValues(places, 3, adjacency, 1, 0.55)
    smoothValues(places, 3, adjacency, 1, -0.57)
  }
  const normals = vertexNormals(places, indices)
  return new Map(list.map((p, i) => [p, [0, 1, 2].map((c) => places[i * 3 + c] + normals[i * 3 + c] * THICK) as Vec3]))
}

/** The pieces of the layout side by side in rows, each in the size that it has on the hand. */
function packed(uv: Float32Array, triangles: Uint32Array, places: Float32Array, shelf: { x: number; y: number; tall: number }): Float32Array {
  const root = Int32Array.from({ length: uv.length / 2 }, (_, i) => i)
  const find = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]]
    return i
  }
  for (let t = 0; t < triangles.length; t += 3) for (const k of [1, 2]) root[find(triangles[t + k])] = find(triangles[t])
  interface Piece { corners: number[]; flat: number; real: number }
  const pieces = new Map<number, Piece>()
  for (let i = 0; i < root.length; i++) {
    const r = find(i)
    const piece = pieces.get(r) ?? { corners: [], flat: 0, real: 0 }
    piece.corners.push(i)
    pieces.set(r, piece)
  }
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]]
    const piece = pieces.get(find(a))!
    piece.flat += Math.abs((uv[b * 2] - uv[a * 2]) * (uv[c * 2 + 1] - uv[a * 2 + 1]) - (uv[c * 2] - uv[a * 2]) * (uv[b * 2 + 1] - uv[a * 2 + 1])) / 2
    const [u, v] = [b, c].map((q) => [0, 1, 2].map((k) => places[q * 3 + k] - places[a * 3 + k]))
    piece.real += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
  }
  const out = new Float32Array(uv.length)
  const boxes = [...pieces.values()].map(({ corners, flat, real }) => {
    const [xs, ys] = [corners.map((i) => uv[i * 2]), corners.map((i) => uv[i * 2 + 1])]
    const least = (list: number[]) => list.reduce((a, b) => Math.min(a, b), Infinity)
    const most = (list: number[]) => list.reduce((a, b) => Math.max(a, b), -Infinity)
    const [x, y] = [least(xs), least(ys)]
    const scale = Math.min(Math.sqrt(real / Math.max(1e-12, flat)) / TEXEL, (WIDE - 2 * GAP) / Math.max(1e-6, most(xs) - x))
    return { corners, x, y, scale, wide: (most(xs) - x) * scale, tall: (most(ys) - y) * scale }
  })
  for (const box of boxes.sort((a, b) => b.tall - a.tall)) {
    if (shelf.x + box.wide + GAP > WIDE) {
      shelf.x = GAP
      shelf.y += shelf.tall + GAP
      shelf.tall = 0
    }
    for (const i of box.corners) {
      out[i * 2] = shelf.x + (uv[i * 2] - box.x) * box.scale
      out[i * 2 + 1] = shelf.y + (uv[i * 2 + 1] - box.y) * box.scale
    }
    shelf.x += box.wide + GAP
    shelf.tall = Math.max(shelf.tall, box.tall)
  }
  return out
}
