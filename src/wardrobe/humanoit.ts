/**
 * Drives Humanoit's garment builders (MIT, vendored unmodified) on our body. A builder expects a "body" with
 * joint names and a "frame" with a posed surface. The dress form supplies both, so the cloth is cut for the
 * exact body on screen, including everything the shape sliders and the photo changed.
 */
import { BONES } from '@/body/skeleton'
import type { Vec3 } from '@/core/vec'
import { jacketBuilder } from '@vendor/humanoit/clothing/jacket-builder.js'
import type { Form } from './form'

export interface HumanoitBody {
  jointNames: string[]
  triangles: Uint32Array
}

export interface HumanoitFrame {
  positions: Float32Array
  joints: Float32Array
  rotations: Float32Array
  /** Centimetres. */
  stature: number
  /** Item 4 is the waist ring: vertex triples with weights, whose mean height is the waist. */
  samples: number[][][]
}

export interface HumanoitRegion {
  fit?: Record<string, number>
}

export interface HumanoitItem {
  type: string
  regions: Record<string, { fit: Record<string, number> }>
}

export interface GarmentBuilder {
  positions: number[]
  uv: number[]
  regions: string[]
  occlusion: number[]
  finish(): { positions: Float32Array; uv: Float32Array; indices: Uint32Array; regions: string[]; groups: { name: string; start: number; count: number }[] }
}

export interface Design {
  regions: Record<string, HumanoitRegion>
  clearance?: number
  cut(builder: GarmentBuilder, body: HumanoitBody, frame: HumanoitFrame, item: HumanoitItem): void
}

/** The builders in use. Each is a separate download, fetched when it is first worn. */
const DESIGNS = {
  tourTee: () => import('@vendor/humanoit/clothing/night/tourTee.js'),
  knitCrew: () => import('@vendor/humanoit/clothing/night/knitCrew.js'),
  hoodie: () => import('@vendor/humanoit/clothing/night/hoodie.js'),
  motoJacket: () => import('@vendor/humanoit/clothing/night/motoJacket.js'),
  cargo: () => import('@vendor/humanoit/clothing/night/cargo.js'),
  cutoff: () => import('@vendor/humanoit/clothing/night/cutoff.js'),
  plaidMini: () => import('@vendor/humanoit/clothing/night/plaidMini.js'),
  slipDress: () => import('@vendor/humanoit/clothing/night/slipDress.js'),
  plaidDress: () => import('@vendor/humanoit/clothing/night/plaidDress.js'),
  highTops: () => import('@vendor/humanoit/clothing/night/highTops.js'),
  boots: () => import('@vendor/humanoit/clothing/night/boots.js'),
  eyeletBelt: () => import('@vendor/humanoit/clothing/night/eyeletBelt.js'),
  pendant: () => import('@vendor/humanoit/clothing/night/pendant.js'),
  glasses: () => import('@vendor/humanoit/clothing/eyewear/clothing/night/glasses.js'),
} satisfies Record<string, () => Promise<Design>>

export type DesignId = keyof typeof DESIGNS

/** A cut garment in the fitting pose. */
export interface Cut {
  positions: Float32Array
  uvs: Float32Array
  indices: Uint32Array
  /** Named regions as runs of `indices`. */
  groups: { name: string; start: number; count: number }[]
  /** Region of each vertex. */
  regions: string[]
  /** 0 open to the sky, 1 deep in a fold. */
  occlusion: Float32Array
  /** Space between the cloth and the form that the design asks for. */
  clearance: number
}

/** Our skeleton under the names the builders look up. */
function describe(form: Form): { body: HumanoitBody; frame: HumanoitFrame } {
  const names = [...BONES]
  const points: Vec3[] = form.world.p.map((p) => [...p])
  const at = (name: string) => points[names.indexOf(name)]
  const between = (name: string, a: string, b: string, t: number) => {
    const [p, q] = [at(a), at(b)]
    names.push(name)
    points.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t])
  }
  between('spine_04', 'spine_03', 'neck_01', 0.295)
  between('spine_05', 'spine_03', 'neck_01', 0.632)
  between('neck_02', 'neck_01', 'head', 0.47)
  for (const s of ['l', 'r']) between(`calf_twist_01_${s}`, `calf_${s}`, `foot_${s}`, 0.42)

  // The builders measure millimetres from the waist to the neck, so the waist sits at a fixed share of the torso.
  const [thigh, neck] = [at('thigh_l')[1], at('neck_01')[1]]
  const waist = thigh + 0.361 * (neck - thigh)
  const p = form.fit
  const t = form.plan.triangles
  const ring: number[][] = []
  for (let f = 0; f < t.length; f += 3)
    for (let e = 0; e < 3; e++) {
      const [a, b] = [t[f + e], t[f + ((e + 1) % 3)]]
      if (a > b || Math.abs(p[a * 3]) > 0.3) continue
      const [ya, yb] = [p[a * 3 + 1] - waist, p[b * 3 + 1] - waist]
      if (ya * yb >= 0) continue
      const s = ya / (ya - yb)
      ring.push([a, b, a, 1 - s, s, 0])
    }
  const samples: number[][][] = []
  samples[4] = ring
  const rotations = new Float32Array(names.length * 4)
  for (let i = 3; i < rotations.length; i += 4) rotations[i] = 1
  let top = 0
  for (let i = 1; i < p.length; i += 3) top = Math.max(top, p[i])
  return { body: { jointNames: names, triangles: t }, frame: { positions: p, joints: Float32Array.from(points.flat()), rotations, stature: top * 100, samples } }
}

/**
 * The glasses are placed by numbered points of Humanoit's head. These are the same places on ours: bridge of the
 * nose (820, 3891, 2935), brow and upper lip (2949, 2970), cheekbones, tops of the ears and the head beside them.
 */
const FACE: Record<number, number> = {
  3891: 132, 820: 132, 2935: 132, 2949: 227, 2970: 343,
  9958: 12001, 15954: 5402, 9921: 12001, 15919: 5402,
  8143: 12364, 14121: 5767, 22111: 12161, 19098: 5564,
}

/** Glasses for the face of a body at rest. */
export async function cutGlasses(form: Form, fit: Record<string, Record<string, number>> = {}): Promise<Cut> {
  const design: Design = await DESIGNS.glasses()
  const positions = new Float32Array(22112 * 3)
  for (const [theirs, ours] of Object.entries(FACE)) positions.set(form.base.subarray(ours * 3, ours * 3 + 3), Number(theirs) * 3)
  const { body, frame } = describe(form)
  return cutWith(design, 'glasses', body, { ...frame, positions }, fit)
}

/** `fit` overrides numbers of the design by region, for example { whole: { length: 120 } }. */
export async function cutDesign(id: DesignId, form: Form, fit: Record<string, Record<string, number>> = {}): Promise<Cut> {
  const design: Design = await DESIGNS[id]()
  const { body, frame } = describe(form)
  return cutWith(design, id, body, frame, fit)
}

function cutWith(design: Design, id: DesignId, body: HumanoitBody, frame: HumanoitFrame, fit: Record<string, Record<string, number>>): Cut {
  const regions = Object.fromEntries(Object.entries(design.regions).map(([name, region]) => [name, { ...region, fit: { ...region.fit, ...fit[name] } }]))
  const builder = jacketBuilder(frame)
  builder.occlusion = []
  design.cut(builder, body, frame, { type: id, regions })
  const { positions, uv, indices, regions: names, groups } = builder.finish()
  const occlusion = new Float32Array(names.length)
  for (let i = 0; i < occlusion.length; i++) occlusion[i] = builder.occlusion[i] ?? 0
  return { positions, uvs: uv, indices, groups, regions: names, occlusion, clearance: design.clearance ?? 0.002 }
}
