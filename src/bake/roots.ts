/**
 * Where the hair of a person grows, for the skin below it. The photo shows how hair begins: fine, sparse, with skin
 * between it. No strands do that as well, so the first centimetre of it stays a picture on the skin, and strands take over
 * from there. The alpha of the skin map tells it to the material: 1 is skin, down to a half lies the hair of the picture,
 * and down to 0 the scalp under dense strands.
 */
import type { Strands } from '@/avatar/types'
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { aboveHairline, faded, Scalp, skullOf } from '@/hair/scalp'

/** Metres around a vertex in which roots are counted, and the share of the usual count from which on hair grows there. */
const REACH = 0.009
const FEW = 0.06

/** Metres behind the hairline that the picture reaches, and where the strands have taken over completely. */
export const RIM = 0.008
export const DEEP = 0.014

/** Far from any hair, or beside hair that ends without fading out. */
export const NOWHERE = Math.fround(-0.05)
/** Hair above ears and nape that is shorter than this (metres) fades out towards the skin instead of ending like a cap. */
const CLOSE_CUT = 0.034

/**
 * How many metres each skin vertex lies behind the hairline. `rest` is the body at rest, like the strands. Before the line it is
 * negative: the way to the line where the sides are cut short, NOWHERE beside longer hair and on bare skin.
 */
export function behindHairline(rest: Float32Array, hair: Strands | null): Float32Array {
  const out = new Float32Array(SKIN_VERTS).fill(NOWHERE)
  if (!hair?.count) return out
  const { count, points, positions } = hair
  const cells = new Map<number, number[]>()
  const cell = (x: number, y: number, z: number) => (Math.floor(x / REACH) + 512) * 1048576 + (Math.floor(y / REACH) + 64) * 1024 + Math.floor(z / REACH) + 512
  let low = Infinity
  for (let s = 0; s < count; s++) {
    const o = s * points * 3
    low = Math.min(low, positions[o + 1])
    const key = cell(positions[o], positions[o + 1], positions[o + 2])
    const list = cells.get(key)
    if (list) list.push(o)
    else cells.set(key, [o])
  }
  const head: number[] = []
  const around = new Float32Array(SKIN_VERTS)
  for (let v = 0; v < SKIN_VERTS; v++) {
    const [x, y, z] = [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]]
    if (y < low - 0.06) continue
    head.push(v)
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++)
          for (const o of cells.get(cell(x + i * REACH, y + j * REACH, z + k * REACH)) ?? []) {
            const d = ((positions[o] - x) ** 2 + (positions[o + 1] - y) ** 2 + (positions[o + 2] - z) ** 2) / REACH ** 2
            if (d < 1) around[v] += (1 - d) ** 2
          }
  }
  const some = head.map((v) => around[v]).filter((v) => v > 0).sort((a, b) => a - b)
  if (!some.length) return out
  const least = some[Math.floor(some.length * 0.6)] * FEW
  const nearest = (v: number, others: number[]) => {
    let near = 1
    for (const b of others) near = Math.min(near, (rest[b * 3] - rest[v * 3]) ** 2 + (rest[b * 3 + 1] - rest[v * 3 + 1]) ** 2 + (rest[b * 3 + 2] - rest[v * 3 + 2]) ** 2)
    return Math.min(0.05, Math.sqrt(near))
  }
  const [bare, grown] = [head.filter((v) => around[v] < least), head.filter((v) => around[v] >= least)]
  for (const v of grown) out[v] = nearest(v, bare)
  const sides = sidesOf(rest, hair)
  if (sides > CLOSE_CUT) return out
  const line = grown.filter((v) => out[v] < 0.015)
  for (const v of bare) out[v] = -nearest(v, line)
  // clipped sides are faded: seen from there the line at which hair is full lies further up
  const clipped = 1 - smoothstep(0.006, 0.012, sides)
  if (clipped > 0) {
    const { center, radii } = skullOf(rest)
    for (const v of head) {
      const p = [0, 1, 2].map((c) => (rest[v * 3 + c] - center[c]) / radii[c])
      const l = Math.hypot(...p) || 1
if (out[v] <= NOWHERE) continue
      const f = faded(p[0] / l, p[1] / l, p[2] / l)
      const full = Math.min(out[v], lerp(0, 0.02, f)) - 0.75 * (1 - f) * reachOf(angleOf(p[0], p[2]))
      if (f < 1) out[v] = Math.max(NOWHERE, lerp(out[v], full, clipped))
    }
  }
  return out
}

/** Usual length of the hair that grows next to the hairline above the ears and at the nape, in metres. */
function sidesOf(rest: Float32Array, { count, points, positions }: Strands): number {
  const { center, radii } = skullOf(rest)
  const lengths: number[] = []
  for (let s = 0; s < count; s += Math.max(1, count >> 13)) {
    const o = s * points * 3
    const [x, y, z] = [0, 1, 2].map((c) => (positions[o + c] - center[c]) / radii[c])
    const l = Math.hypot(x, y, z) || 1
    if (angleOf(x, z) < 80 || aboveHairline(x / l, y / l, z / l) > 0.4) continue
    let length = 0
    for (let i = o + 3; i < o + points * 3; i += 3) length += Math.hypot(positions[i] - positions[i - 3], positions[i + 1] - positions[i - 2], positions[i + 2] - positions[i - 1])
    lengths.push(length)
  }
  return lengths.sort((a, b) => a - b)[lengths.length >> 1] ?? 0
}

/** Degrees around the head, 0 at the face and 180 at the nape. */
const angleOf = (x: number, z: number) => Math.abs(Math.atan2(x, z)) * (180 / Math.PI)

/** How far a fade reaches down on the skin below the last strands, in metres, and how dense it still is at the strands. */
const FADED = 0.024
/** The same at the temple, where the hair ends sooner. */
const FADED_TEMPLE = 0.01
const reachOf = (angle: number) => lerp(FADED_TEMPLE, FADED, smoothstep(62, 88, angle))
const AT_LINE = 0.82

/**
 * How much the hair darkens the skin, 0 to 1 per skin vertex: every head of short hair shows its colour down to the skin, in full
 * behind the sharp line of the forehead, and thinning out above ears and nape. `behind` comes from behindHairline.
 */
export function undercoat(model: BodyModel, behind: Float32Array): Float32Array {
  const { ears, places } = new Scalp(model)
  const out = new Float32Array(SKIN_VERTS)
  for (let v = 0; v < SKIN_VERTS; v++) {
    const b = behind[v]
    if (b <= NOWHERE || ears[v]) continue
    const angle = angleOf(places[v * 3], places[v * 3 + 2])
    const back = smoothstep(38, 58, angle)
    const sharp = smoothstep(-0.002, 0.007, b)
    const soft = b > 0 ? AT_LINE + (1 - AT_LINE) * smoothstep(0, 0.015, b) : AT_LINE * smoothstep(-reachOf(angle), 0, b) ** 1.25
    out[v] = sharp + (soft - sharp) * back
  }
  return out
}

/** Share of a texel that is hair where `dense` of the scalp is covered: hairs are single dark dots where they are few. `grain` is 0 to 1. */
export const speckled = (dense: number, grain: number) => clamp(dense + (grain - 0.5) * 1.5 * Math.sqrt(Math.max(0, dense * (1 - dense))), 0, 1)

/** 1 wherever hair grows at all, however sparse it is there. The hairline lies somewhere between two vertices. */
export const grows = (behind: number) => smoothstep(0, 0.0035, behind)
/** How much of the scalp dense strands cover. */
export const covers = (behind: number) => smoothstep(0.004, 0.02, behind)

/** Alpha of the skin map for hair in the picture and for the scalp under strands. */
export const coverOf = (drawn: number, dense: number) => 1 - 0.5 * drawn - 0.5 * dense
