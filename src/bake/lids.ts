/**
 * What makes the skin around the eyes dark in a photo: the shape of the face, the shadows of brow, nose and hair, or
 * make-up and dark lids. The last ones belong to the person, and are what the others cannot explain.
 */
import { averageShape, SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { eyeOf, SIDES } from '@/body/eyes'
import type { RenderSurface } from '@/body/surface'
import { lerp, smoothstep } from '@/core/linalg'
import { applyStencil } from '@/core/mesh'
import { rasterTriangles } from '@/core/raster'
import { reachOfLight } from '@/render/reach'
import type { SeenSkin, SkinMap } from './seen'
import { ofBytes } from './shadows'

export interface Lids {
  /** How near each point is to an eye, and the share of the light that can be expected on it, against calm skin. */
  near: Float32Array
  open: Float32Array
  /** From 0 to 1: how sure it is that no hard shadow darkens the lids. */
  soft: number
  /** For every texel the one on the other half of the face, or -1. */
  twin: Int32Array
}

/**
 * Millimetres from the middle of an eyeball between which make-up fades out: beside the eye, above it and below it. Below, the
 * upper lashes hang over the skin more often than it is painted, so only `BELOW` of it counts at the edge of that lid.
 */
const ASIDE = [18, 13]
const ABOVE = [19, 12]
const UNDER = [10.5, 4.5]
const BELOW = 0.65
/** Skin within this radius is beside an eye. The nostrils are further away. */
const BESIDE = 42
/** This part of the skin beside an eye is darker than the shadows that are taken for usual there. Fewer texels than `ENOUGH` tell nothing. */
const DEEPEST = 0.1
const ENOUGH = 400
/** The deeper these shadows are, the more they differ from place to place, and the folds of the lids are the darkest place of all. */
const VARIED = 1.4
/** Shares of the light that are left in the shadows beside the eyes, from hard sun to light from everywhere. */
const SOFT = [0.35, 0.7]
/** Texels of which the photo shows at least this much, of 255, and that are no hair. */
const SURE = 150
const HAIR = 40

/** Per skin vertex: which half of the body it is on, 1 for the left, -1 for the right one and 0 in the middle; how much it can be painted together with the eye there, 0 to 1; and the half again for skin beside the eye, 0 elsewhere. */
export function aroundEyes(model: BodyModel): { half: Float32Array; near: Float32Array; beside: Float32Array } {
  const plain = model.shape(averageShape())
  const eyes = SIDES.map((side) => eyeOf(model, plain, side))
  const [half, near, beside] = [0, 1, 2].map(() => new Float32Array(SKIN_VERTS))
  for (let v = 0; v < SKIN_VERTS; v++) {
    half[v] = Math.abs(plain[v * 3]) < 1e-4 ? 0 : Math.sign(plain[v * 3])
    const { centre } = eyes[half[v] > 0 ? 0 : 1]
    const [x, y, z] = [0, 1, 2].map((c) => 1000 * (plain[v * 3 + c] - centre[c]))
    if (z < 0) continue
    const height = y > 0 ? smoothstep(ABOVE[0], ABOVE[1], y) : smoothstep(UNDER[0], UNDER[1], -y) * (1 - (1 - BELOW) * smoothstep(0, 4, -y))
    near[v] = height * smoothstep(ASIDE[0], ASIDE[1], Math.abs(x))
    if (!near[v] && Math.hypot(x, y) < BESIDE) beside[v] = half[v]
  }
  return { half, near, beside }
}

/** Share of the photo's light that the face itself lets through to each point of the head, against the usual place on it. */
function openTo(light: Float32Array, { pointTris }: RenderSurface, points: Float32Array, head: Float32Array): Float32Array {
  const triangles: number[] = []
  for (let t = 0; t < pointTris.length; t += 3) if (head[pointTris[t]] > 0.5) triangles.push(pointTris[t], pointTris[t + 1], pointTris[t + 2])
  // everything else would only make the pictures of the head coarser
  const place = new Int32Array(head.length).fill(-1)
  const own = Uint32Array.from(new Set(triangles))
  own.forEach((p, i) => (place[p] = i))
  const reach = reachOfLight({ points: Float32Array.from({ length: own.length * 3 }, (_, i) => points[own[(i / 3) | 0] * 3 + (i % 3)]), triangles: triangles.map((p) => place[p]), hair: null, light })
  const usual = Math.max(0.05, reach.slice().sort()[Math.floor(reach.length * 0.7)])
  return Float32Array.from(place, (i) => (i < 0 ? 1 : Math.min(1, reach[i] / usual)))
}

/** Share of the photo's light in the deep shadows beside the left and the right eye. `beside` has a value per point. */
export function shadowsBeside({ surface: { tris, pointTris }, xy, size }: SkinMap, { color, shadow, drawn }: Pick<SeenSkin, 'color' | 'shadow' | 'drawn'>, beside: Float32Array): [left: number, right: number] {
  const picked: number[] = []
  const signs: number[] = []
  for (let t = 0; t < tris.length; t += 3) {
    const sum = beside[pointTris[t]] + beside[pointTris[t + 1]] + beside[pointTris[t + 2]]
    if (Math.abs(sum) < 2) continue
    picked.push(tris[t], tris[t + 1], tris[t + 2])
    signs.push(sum)
  }
  const bins = [new Uint32Array(256), new Uint32Array(256)]
  rasterTriangles(xy, 2, picked, size, size, (pixel, t) => {
    if (color.data[pixel * 4 + 3] >= SURE && drawn[pixel] < HAIR) bins[signs[t] > 0 ? 0 : 1][shadow[pixel * 3]]++
  })
  return bins.map((bin) => {
    const all = bin.reduce((a, b) => a + b, 0)
    if (all < ENOUGH) return 1
    let byte = 0
    for (let sum = bin[0]; sum < all * DEEPEST; ) sum += bin[++byte]
    return Math.min(1, ofBytes(byte, 0, 0).share)
  }) as [number, number]
}

/** Everything that tells make-up from shadows. `light` is that of the photo, `points` and `head` belong to the points of the surface. */
export function lidsOf(model: BodyModel, map: SkinMap, seen: SeenSkin, light: Float32Array, points: Float32Array, head: Float32Array, twin: Int32Array): Lids {
  const { surface } = map
  const around = aroundEyes(model)
  const perPoint = (of: Float32Array) => applyStencil(surface.stencil, of, 1)
  // darkness that is no deeper than the shadows beside an eye can be one of them: the sun makes hard ones that `openTo` does not know
  const [left, right] = shadowsBeside(map, seen, perPoint(around.beside))
  const least = Math.min(left, right)
  const soft = smoothstep(SOFT[0], SOFT[1], least)
  // one sun shines on both eyes: the brow can throw a shadow on the one that is as deep as that of the nose beside the other
  const deep = perPoint(around.half.map((side) => lerp(least, side > 0 ? left : right, soft) ** VARIED))
  const open = openTo(light, surface, points, head)
  return { near: perPoint(around.near), open: open.map((v, i) => Math.min(v, deep[i])), soft, twin }
}
