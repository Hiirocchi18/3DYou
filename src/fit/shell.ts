/**
 * The surface the clothes of a photo are cut from: the second skin over trunk, arms, legs and feet, and for skirts
 * a tube that takes the place of its lower trunk. Every triangle belongs to a part of the body, along which the
 * photo is rolled out, and to a piece of the texture layout.
 */
import { applyStencil, subdivideQuads, triangulate, vertexNormals } from '@/core/mesh'
import { edgesOf, type Edges } from './edges'
import type { Binding, Patch } from './patch'

/** SEAT is the lower trunk of what is worn under a skirt. The feet keep the numbers of their layout pieces plus two. */
export const PARTS = ['trunk', 'arm_l', 'arm_r', 'leg_l', 'leg_r', 'foot_l', 'foot_r', 'seat'] as const
export const TRUNK = 0
export const ARM_L = 1
export const ARM_R = 2
export const LEG_L = 3
export const LEG_R = 4
export const FOOT_L = 5
export const FOOT_R = 6
export const SEAT = 7
export const isArm = (part: number) => part === ARM_L || part === ARM_R
export const isLeg = (part: number) => part === LEG_L || part === LEG_R
export const isFoot = (part: number) => part === FOOT_L || part === FOOT_R

/** Where every quad of the clothes template lies on the cloth, in metres with y up (suit.pack). */
export interface SuitLayout {
  uv: Float32Array
  corners: ArrayLike<number>
}

export interface Shell {
  count: number
  /** For neighbours only: the last corner repeats for triangles. */
  quads: Uint32Array
  triangles: Uint32Array
  bones: Uint16Array
  weights: Float32Array
  binding: Binding
  /** Part per triangle. */
  partOf: Uint8Array
  /** Texture places in metres with y up, and which one every corner of the triangles uses. */
  uv: Float32Array
  corners: Uint32Array
  /** Layout piece per triangle. */
  pieces: Uint8Array
  /** Height of the crotch at rest. */
  crotch: number
}

export const normalsOf = (shell: Shell, points: Float32Array): Float32Array => vertexNormals(points, shell.triangles)
export const edgesOfShell = (shell: Shell, points: ArrayLike<number>): Edges => edgesOf(shell.quads, points, shell.count)

/** `pieces` is the layout piece per coarse quad: trunk with legs, sleeves, feet. `body` holds the smooth body at rest. */
export function shellOf(patch: Patch, pieces: Uint8Array, layout: SuitLayout, body: Float32Array): Shell {
  const crotch = patch.crotch(body)
  const { quads, triangles } = patch
  const children = quads.length / 4 / pieces.length
  const pieceOf = Uint8Array.from({ length: triangles.length / 3 }, (_, t) => pieces[Math.floor((t >> 1) / children)])
  const partOf = pieceOf.map((piece, t) => {
    if (piece > 0) return piece < 3 ? piece : piece + 2
    let x = 0
    let y = 0
    for (let k = 0; k < 4; k++) {
      x += body[quads[(t >> 1) * 4 + k] * 3] / 4
      y += body[quads[(t >> 1) * 4 + k] * 3 + 1] / 4
    }
    return y > crotch ? TRUNK : x > 0 ? LEG_L : LEG_R
  })
  const { uv, corners } = divide(layout)
  return { count: patch.count, quads, triangles, bones: patch.bones, weights: patch.weights, binding: patch.binding, partOf, uv, corners, pieces: pieceOf, crotch }
}

/** Texture corners of the finely divided template, in the order of the patch's triangles. */
let divided: { layout: SuitLayout; uv: Float32Array; corners: Uint32Array } | null = null
function divide(layout: SuitLayout): { uv: Float32Array; corners: Uint32Array } {
  if (divided?.layout === layout) return divided
  let { uv } = layout
  let corners: Uint32Array = Uint32Array.from(layout.corners)
  for (let level = 0; level < 2; level++) {
    const fine = subdivideQuads(corners, uv.length / 2, 'linear')
    uv = applyStencil(fine.stencil, uv, 2)
    corners = fine.quads
  }
  divided = { layout, uv, corners: triangulate(corners) }
  return divided
}

/** Cloth that takes the place of a part of the shell. Its points come after those of the shell. */
export interface Addition {
  points: number
  /** Corners below the shell's count are points of the shell itself. */
  faces: number[][]
  bones: Uint16Array
  weights: Float32Array
  binding: Binding
  uv: Float32Array
  /** Texture corners per face. */
  uvFaces: number[][]
}

/**
 * Joins a skirt to the shell. `kept` tells for every triangle of the trunk whether it stays above the skirt. The
 * rest of the lower trunk, from `waist` down, becomes the seat of what is worn below, with points of its own where
 * it lies under cloth that stays. Both tests have to
 * answer alike for the two halves of a quad. Returns the shell and, for each of its points, where it comes from (a
 * point of the old shell, or -1 for the skirt) and whether it may lie under the skirt.
 */
export function joinSkirt(shell: Shell, kept: (triangle: number) => boolean, waist: (triangle: number) => boolean, skirt: Addition): { shell: Shell; from: Int32Array; inner: Uint8Array } {
  const { count, triangles, partOf } = shell
  const total = partOf.length
  const upper = new Uint8Array(count)
  for (let t = 0; t < total; t++) if (partOf[t] !== TRUNK || kept(t)) for (let k = 0; k < 3; k++) if (partOf[t] < LEG_L) upper[triangles[t * 3 + k]] = 1
  const parts = Array.from(partOf, (p, t) => (p !== TRUNK || kept(t) ? p : SEAT))
  const list = Array.from(triangles)
  const corners = Array.from(shell.corners)
  const pieces = Array.from(shell.pieces)
  // the skirt
  const quads = Array.from(shell.quads)
  const first = shell.uv.length / 2
  skirt.faces.forEach((face, f) => {
    const uv = skirt.uvFaces[f].map((q) => q + first)
    for (let k = 2; k < face.length; k++) {
      list.push(face[0], face[k - 1], face[k])
      corners.push(uv[0], uv[k - 1], uv[k])
      parts.push(TRUNK)
      pieces.push(SKIRT_PIECE)
    }
    quads.push(face[0], face[1], face[2], face[3] ?? face[2])
  })
  // the seat, with its own points below cloth that stays
  const twin = new Map<number, number>()
  const start = count + skirt.points
  const seat = (v: number) => {
    if (!upper[v]) return v
    let i = twin.get(v)
    if (i === undefined) twin.set(v, (i = start + twin.size))
    return i
  }
  for (let t = 0; t < total; t++) {
    if (partOf[t] !== TRUNK) continue
    if (kept(t) && !waist(t)) continue
    const own = [0, 1, 2].map((k) => seat(triangles[t * 3 + k]))
    if (kept(t)) {
      list.push(...own)
      corners.push(shell.corners[t * 3], shell.corners[t * 3 + 1], shell.corners[t * 3 + 2])
      parts.push(SEAT)
      pieces.push(shell.pieces[t])
      quads.push(own[0], own[1], own[2], own[2])
    } else {
      for (let k = 0; k < 3; k++) list[t * 3 + k] = own[k]
      if (t % 2 === 0) for (let k = 0; k < 4; k++) quads[(t >> 1) * 4 + k] = seat(shell.quads[(t >> 1) * 4 + k])
    }
  }
  const twins = [...twin.keys()]
  const from = Int32Array.from({ length: start + twins.length }, (_, i) => (i < count ? i : i < start ? -1 : twins[i - start]))
  const inner = Uint8Array.from(from, (v, i) => (i >= start ? 1 : v >= 0 && !upper[v] ? 1 : 0))
  const extend = <T extends Uint16Array | Float32Array>(own: T, more: T, size: number, make: (n: number) => T): T => {
    const out = make(from.length * size)
    from.forEach((v, i) => {
      for (let c = 0; c < size; c++) out[i * size + c] = v < 0 ? more[(i - count) * size + c] : own[v * size + c]
    })
    return out
  }
  const words = (n: number) => new Uint16Array(n)
  const floats = (n: number) => new Float32Array(n)
  const uv = new Float32Array(shell.uv.length + skirt.uv.length)
  uv.set(shell.uv)
  uv.set(skirt.uv, shell.uv.length)
  return {
    shell: {
      count: from.length,
      quads: Uint32Array.from(quads),
      triangles: Uint32Array.from(list),
      bones: extend(shell.bones, skirt.bones, 4, words),
      weights: extend(shell.weights, skirt.weights, 4, floats),
      binding: { ids: extend(shell.binding.ids, skirt.binding.ids, 3, words), weights: extend(shell.binding.weights, skirt.binding.weights, 3, floats) },
      partOf: Uint8Array.from(parts),
      uv,
      corners: Uint32Array.from(corners),
      pieces: Uint8Array.from(pieces),
      crotch: shell.crotch,
    },
    from,
    inner,
  }
}

/** Number of the skirt among the pieces of the layout, after trunk, sleeves and feet. */
export const SKIRT_PIECE = 5
