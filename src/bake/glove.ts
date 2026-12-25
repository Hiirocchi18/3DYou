/**
 * Gloves of the photo as a garment. Where the photo shows a glove it gives the colour, the creases and the shine; everywhere else
 * the glove has its plain colour. The hand below keeps the skin of this person.
 */
import type { ScanGarment } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import type { Joints, Side } from '@/body/skeleton'
import type { RenderSurface } from '@/body/surface'
import { gaussianBlur, luminance, morph, rgba } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { vertexNormals } from '@/core/mesh'
import { rasterTriangles } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import type { Glove, Gloves } from './gloveFind'
import { gloveSheets, type GloveSheet } from './gloveShape'
import { least, shade } from './light'
import { lightByte } from './lit'
import type { Shot } from './shot'
import { grow } from './skin'
import { average, EPS, toByte } from './texels'
import { seenOn } from './wristShown'
import { AROUND, CELL, ROWS, tubeOf, WRIST_ROW } from './wristTube'

/** How far a glove goes up the arm below a sleeve, and at least, in metres. */
const LENGTH = 0.06
const SHORTEST = 0.012
/** Cells at the edge of what counts as glove that show other things as well. */
const EDGE = 3
/** Texels over which the light on a glove changes, and those over which it goes on where the photo shows none of it. */
const SLOW = 14
const BEYOND = 40
/** Most by which creases and shine differ from the plain colour, as a log. */
const CREASE = 0.55
/** Darkest and lightest colour of leather or wool. */
const TONES = [0.008, 0.7] as const
/** Unevenness of leather that nobody saw. */
const GRAIN = 0.07

export interface GloveBake {
  model: Pick<BodyModel, 'skinBones' | 'skinWeights'>
  surface: RenderSurface
  joints: Joints
  /** Base vertices at rest, and the skin in camera space. */
  rest: ArrayLike<number>
  points: Float32Array
  triangles: ArrayLike<number>
  shot: Shot
  light: ArrayLike<number>
}

export function bakeGloves(input: GloveBake, gloves: Gloves): ScanGarment {
  const { model, surface, joints, rest, points, triangles, shot, light } = input
  const lengthOf = (side: Side) => {
    const tube = tubeOf(model, rest, triangles, joints, side)
    return endOf(seenOn(tube, shot, light, points, triangles))
  }
  const lengths = { l: lengthOf('l'), r: lengthOf('r') }
  const { sheets, width, height } = gloveSheets(surface, rest, joints, lengths)
  const tone = toneOf(gloves.seen, shot, light)
  const n = width * height
  const [look, sure, cover] = [new Float32Array(n * 3), new Float32Array(n), new Float32Array(n)]
  const inner = gloves.seen.map((glove) => ({ ...glove, mask: morph(glove.mask, -EDGE) }))
  const posed = surface.points(points)
  const facing = vertexNormals(posed, surface.pointTris)
  const covered = new Uint8Array(n)
  for (const sheet of sheets) {
    const glove = inner.find(({ side }) => side === sheet.side)
    if (glove) readSheet(sheet, glove, { posed, facing, shot, light, width, height, look, sure })
    rasterTriangles(sheet.texels, 2, sheet.triangles, width, height, (pixel, t, b0, b1, b2) => {
      covered[pixel] = 1
      const at = (k: number) => sheet.up[sheet.triangles[t * 3 + k]]
      // the edge runs around the arm, half a millimetre soft
      cover[pixel] = smoothstep(0.001, -0.001, b0 * at(0) + b1 * at(1) + b2 * at(2) - lengths[sheet.side])
    })
  }
  const maps = paint({ look, sure, cover, covered, tone, width, height })
  return { ...meshOf(sheets, surface, rest, width, height), id: 'photo:gloves', label: 'Gloves', slot: 'accessory', layer: 0.5, maps, roughness: 0.55 }
}

/** How far up the arm a glove goes: to where the photo shows bare skin all across it, or some way into the sleeve. */
function endOf({ seen, skin }: { seen: Float32Array; skin: Float32Array }): number {
  let run = 0
  for (let y = WRIST_ROW + Math.round(0.02 / CELL); y >= WRIST_ROW - LENGTH / CELL; y--) {
    let [bare, all] = [0, 0]
    for (let x = 0; x < AROUND; x++) {
      const i = Math.min(ROWS - 1, y) * AROUND + x
      if (seen[i] < 0.5) continue
      all++
      if (skin[i] > 0.7) bare++
    }
    run = all > 20 && bare > 0.75 * all ? run + 1 : 0
    // half a centimetre of skin is a gap, less may be an error of the network
    if (run * CELL > 0.005) return Math.max(SHORTEST, (WRIST_ROW - y) * CELL - run * CELL)
  }
  return LENGTH
}

/** Usual colour of the gloves, linear and without the light, from all of their pixels that are neither shine nor gaps. */
function toneOf(gloves: Glove[], shot: Shot, light: ArrayLike<number>): Vec3 {
  const weakest = least(light)
  const [rgb, lit, normal] = [new Float32Array(3), [0, 0, 0], new Float64Array(3)]
  const list: Vec3[] = []
  for (const { x, y, step, mask } of gloves) {
    const { data, width, height } = morph(mask, -EDGE)
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const [px, py] = [x + (i + 0.5) * step, y + (j + 0.5) * step]
        if (!data[j * width + i] || !shot.normal(px, py, normal)) continue
        average(shot.image, px, py, step, rgb)
        shade(light, normal[0], normal[1], normal[2], lit)
        list.push([0, 1, 2].map((c) => rgb[c] / Math.max(weakest, lit[c])) as Vec3)
      }
  }
  list.sort((a, b) => luminance(...a) - luminance(...b))
  const part = list.slice(Math.floor(list.length * 0.3), Math.ceil(list.length * 0.75))
  const tone = [0, 1, 2].map((c) => part.reduce((sum, v) => sum + v[c], 0) / Math.max(1, part.length)) as Vec3
  const level = luminance(...tone) + 1e-5
  return tone.map((v) => (v * clamp(level, ...TONES)) / level) as Vec3
}

interface Sheeting {
  posed: Float32Array
  facing: Float32Array
  shot: Shot
  light: ArrayLike<number>
  width: number
  height: number
  look: Float32Array
  sure: Float32Array
}

/** What the photo shows on one glove, against the smooth light. */
function readSheet({ triangles, texels, points }: GloveSheet, { x: left, y: top, step, mask }: Glove, { posed, facing, shot, light, width, height, look, sure }: Sheeting): void {
  const weakest = least(light)
  const [at, rgb, lit] = [new Float64Array(3), [0, 0, 0], [0, 0, 0]]
  rasterTriangles(texels, 2, triangles, width, height, (pixel, t, b0, b1, b2) => {
    const [a, b, c] = [points[triangles[t * 3]] * 3, points[triangles[t * 3 + 1]] * 3, points[triangles[t * 3 + 2]] * 3]
    const mix = (of: Float32Array, k: number) => b0 * of[a + k] + b1 * of[b + k] + b2 * of[c + k]
    const [px, py, pz] = [mix(posed, 0), mix(posed, 1), mix(posed, 2)]
    const [nx, ny, nz] = [mix(facing, 0), mix(facing, 1), mix(facing, 2)]
    if (!(pz < -0.05)) return
    const towards = -(nx * px + ny * py + nz * pz) / (Math.hypot(px, py, pz) * (Math.hypot(nx, ny, nz) || 1))
    if (towards < 0.15) return
    shot.place(px, py, pz, at)
    const [i, j] = [Math.floor((at[0] - left) / step), Math.floor((at[1] - top) / step)]
    if (i < 0 || j < 0 || i >= mask.width || j >= mask.height || !mask.data[j * mask.width + i]) return
    const w = smoothstep(0.15, 0.45, towards) * shot.visible(at[0], at[1], at[2])
    if (w <= sure[pixel]) return
    shot.color(at[0], at[1], rgb)
    shade(light, nx, ny, nz, lit)
    for (let k = 0; k < 3; k++) look[pixel * 3 + k] = Math.max(0, rgb[k]) / Math.max(weakest, lit[k])
    sure[pixel] = w
  })
}

interface Picture {
  look: Float32Array
  sure: Float32Array
  cover: Float32Array
  covered: Uint8Array
  tone: Vec3
  width: number
  height: number
}

/** Quick changes over the glove are its creases and seams, slow ones the light on it. */
function paint({ look, sure, cover, covered, tone, width, height }: Picture): ScanGarment['maps'] {
  const n = width * height
  const maps = { color: rgba(width, height), extra: rgba(width, height), light: rgba(width, height) }
  const blur = (value: (i: number) => number, sigma: number) => gaussianBlur({ width, height, data: Float32Array.from({ length: n }, (_, i) => value(i)) }, sigma).data
  const log = Float32Array.from({ length: n }, (_, i) => Math.log(luminance(look[i * 3], look[i * 3 + 1], look[i * 3 + 2]) + EPS))
  const [near, level] = [blur((i) => sure[i], SLOW), blur((i) => sure[i] * log[i], SLOW)]
  const own = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    const quick = sure[i] ? sure[i] * CREASE * Math.tanh((log[i] - level[i] / Math.max(1e-4, near[i])) / CREASE) : 0
    const grain = GRAIN * (1 - sure[i]) * (hash(i) - 0.5)
    for (let c = 0; c < 3; c++) own[i * 3 + c] = clamp(tone[c] * Math.exp(quick + grain), 0.003, 0.9)
  }
  const usual = blur((i) => sure[i], BEYOND)
  const glow = [0, 1, 2].map((c) => blur((i) => sure[i] * Math.log((look[i * 3 + c] + EPS) / (own[i * 3 + c] + EPS)), BEYOND))
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      maps.color.data[i * 4 + c] = toByte(own[i * 3 + c])
      // what the light did beside a place goes on for a while
      const beside = Math.exp(glow[c][i] / (usual[i] + 0.05))
      maps.light.data[i * 4 + c] = lightByte(lerp(beside, look[i * 3 + c] / own[i * 3 + c], sure[i]))
    }
    maps.color.data[i * 4 + 3] = Math.round(255 * cover[i])
    maps.extra.data[i * 4 + 1] = 150
    maps.extra.data[i * 4 + 2] = maps.extra.data[i * 4 + 3] = maps.light.data[i * 4 + 3] = 255
  }
  for (const map of [maps.color, maps.light, maps.extra]) grow(map, covered, 4)
  return { ...maps, normal: null }
}

const hash = (i: number) => {
  const x = Math.sin(i * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

/** Hangs both sheets on the body: each point on the three base vertices that count most for it, and the rest as a step away from them. */
function meshOf(sheets: GloveSheet[], { stencil, skin }: RenderSurface, rest: ArrayLike<number>, width: number, height: number): Pick<ScanGarment, 'bindIds' | 'bindWeights' | 'offsets' | 'uvs' | 'indices' | 'bones' | 'weights'> {
  const count = sheets.reduce((sum, { points }) => sum + points.length, 0)
  const [bindIds, bindWeights, offsets, uvs] = [new Uint16Array(count * 3), new Float32Array(count * 3), new Float32Array(count * 3), new Float32Array(count * 2)]
  const [bones, weights] = [new Uint16Array(count * 4), new Float32Array(count * 4)]
  const indices: number[] = []
  let first = 0
  for (const { points, triangles, texels, rest: places } of sheets) {
    points.forEach((p, i) => {
      const v = first + i
      const ways = Array.from({ length: stencil.start[p + 1] - stencil.start[p] }, (_, k) => [stencil.index[stencil.start[p] + k], stencil.weight[stencil.start[p] + k]]).sort((a, b) => b[1] - a[1]).slice(0, 3)
      const sum = ways.reduce((s, [, w]) => s + w, 0)
      for (let c = 0; c < 3; c++) offsets[v * 3 + c] = places[i * 3 + c]
      ways.forEach(([id, w], k) => {
        bindIds[v * 3 + k] = id
        bindWeights[v * 3 + k] = w / sum
        for (let c = 0; c < 3; c++) offsets[v * 3 + c] -= (w / sum) * rest[id * 3 + c]
      })
      bones.set(skin.bones.subarray(p * 4, p * 4 + 4), v * 4)
      weights.set(skin.weights.subarray(p * 4, p * 4 + 4), v * 4)
      uvs[v * 2] = texels[i * 2] / width
      uvs[v * 2 + 1] = 1 - texels[i * 2 + 1] / height
    })
    for (const t of triangles) indices.push(first + t)
    first += points.length
  }
  return { bindIds, bindWeights, offsets, uvs, indices: Uint32Array.from(indices), bones, weights }
}
