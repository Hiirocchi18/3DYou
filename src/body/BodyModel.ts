import { unpackInts } from '@/core/codec'
import { loadPack, type OnBytes } from '@/core/load'
import type { Pack } from '@/core/pack'
import type { Vec3 } from '@/core/vec'
import { macroWeights, MACROS, type Macros } from './macro'
import type { BodyPackData } from './pack'
import type { Joints } from './skeleton'
import { FACE_UNITS, SLIDERS, type FaceUnit } from './sliders'

/** Vertices of the full base mesh. The skin comes first, helper surfaces for clothes follow. */
export const VERTS = 19158
export const SKIN_VERTS = 13380
/** Range of the vertices that span both legs, for whatever hangs around them. */
export const SKIRT_VERTS = [18002, 18722] as const

export interface BodyShape {
  macros: Macros
  /** Shape control id to value, -1 to 1. Missing means 0. */
  details: Partial<Record<string, number>>
}

export type Expression = Partial<Record<FaceUnit, number>>

export const averageShape = (): BodyShape => ({ macros: { ...MACROS, base: [...MACROS.base] }, details: {} })

const DM = 0.1

/** A few vertices of the body, for solvers that evaluate thousands of shapes. Not grounded. */
export interface BodySubset {
  vertices: ArrayLike<number>
  /** Positions in metres for a shape and expression. */
  evaluate(shape: BodyShape, units?: Expression, out?: Float32Array): Float32Array
  /** Offsets in metres of one control at full strength. */
  control(id: string, side: -1 | 1): Float32Array
  unit(name: FaceUnit): Float32Array
}

/** The parametric human: 336 build corners, 130 shape controls and 52 face units on one mesh. */
export class BodyModel {
  readonly quads: Uint16Array
  readonly uvQuads: Uint16Array
  /** Texture coordinates 0..1, v pointing up. */
  readonly uvs: Float32Array
  /** Helper surfaces as quads over the full vertex list. */
  readonly tights: Uint16Array
  readonly skirt: Uint16Array
  readonly hairHelper: Uint16Array
  readonly tongue: Uint16Array
  readonly skinBones: Uint8Array
  /** Four weights per vertex, adding up to 1. */
  readonly skinWeights: Float32Array
  /** The vertex on the other side of the body. */
  readonly mirror: Uint16Array
  /** Places of the 478 MediaPipe face landmarks: three vertices and weights each. */
  readonly faceIds: Uint16Array
  readonly faceWeights: Float32Array
  readonly jointVertices: Record<string, number[]>
  readonly baseLayer: { a: Uint16Array; b: Uint16Array; t: Uint8Array; tris: Uint16Array; part: Uint8Array; hidden: Uint8Array }

  private readonly positions: Float32Array
  private readonly rank: number
  private readonly basis: Float32Array
  private readonly rows: Map<string, Float32Array>
  private readonly sparseStart: Uint32Array
  private readonly sparseIndex: Uint16Array
  private readonly sparseDelta: Float32Array
  private readonly controls: Map<string, number>

  static load(onBytes?: OnBytes): Promise<BodyModel> {
    return loadPack<BodyPackData>('assets/body.pack', onBytes).then((pack) => new BodyModel(pack))
  }

  constructor({ data, arrays }: Pack<BodyPackData>) {
    if (data.sliders.length !== SLIDERS.length || data.sliders.some((id, i) => id !== SLIDERS[i].id)) throw new Error('body.pack does not match this version of the app. Rebuild it with "npm run assets:body".')
    this.positions = arrays.positions as Float32Array
    this.rank = data.rank
    const grain = arrays.grain as Uint8Array
    const packed = arrays.basis as Uint8Array
    this.basis = new Float32Array(data.rank * VERTS * 3)
    for (let k = 0; k < data.rank; k++) {
      const row = unpackInts(packed.subarray(k * VERTS * 9, (k + 1) * VERTS * 9), 3, data.step)
      for (let v = 0; v < VERTS; v++) for (let c = 0; c < 3; c++) row[v * 3 + c] /= grain[v]
      this.basis.set(row, k * VERTS * 3)
    }
    const coefficients = arrays.coefficients as Float32Array
    this.rows = new Map(data.macros.map((name, i) => [name, coefficients.subarray(i * data.rank, (i + 1) * data.rank)]))
    this.sparseStart = arrays.detailStart as Uint32Array
    this.sparseIndex = Uint16Array.from(unpackInts(arrays.detailIndex as Uint8Array))
    this.sparseDelta = unpackInts(arrays.detailDelta as Uint8Array, 3, data.detailStep)
    this.controls = new Map(data.sliders.map((id, i) => [id, i * 2]))
    this.quads = arrays.bodyQuads as Uint16Array
    this.uvQuads = arrays.uvQuads as Uint16Array
    this.uvs = Float32Array.from(arrays.uvs, (x) => x / 65535)
    this.tights = arrays.tights as Uint16Array
    this.skirt = arrays.skirt as Uint16Array
    this.hairHelper = arrays.hairHelper as Uint16Array
    this.tongue = arrays.tongue as Uint16Array
    this.skinBones = arrays.skinBones as Uint8Array
    this.skinWeights = Float32Array.from(arrays.skinWeights, (x) => x / 255)
    this.mirror = arrays.mirror as Uint16Array
    this.faceIds = arrays.faceIds as Uint16Array
    this.faceWeights = arrays.faceWeights as Float32Array
    this.jointVertices = data.joints
    this.baseLayer = {
      a: arrays.layerA as Uint16Array,
      b: arrays.layerB as Uint16Array,
      t: arrays.layerT as Uint8Array,
      tris: arrays.layerTris as Uint16Array,
      part: arrays.layerPart as Uint8Array,
      hidden: arrays.hidden as Uint8Array,
    }
  }

  private blend(macros: Macros): Float64Array {
    const c = new Float64Array(this.rank)
    macroWeights(macros, (name, w) => {
      const row = this.rows.get(name)
      if (row) for (let k = 0; k < c.length; k++) c[k] += row[k] * w
    })
    return c
  }

  private addSparse(shape: number, weight: number, out: Float32Array, scale: number): void {
    for (let i = this.sparseStart[shape]; i < this.sparseStart[shape + 1]; i++) {
      const v = this.sparseIndex[i] * 3
      for (let c = 0; c < 3; c++) out[v + c] += this.sparseDelta[i * 3 + c] * weight * scale
    }
  }

  /**
   * Positions of all vertices at rest, in metres with the soles on y = 0. `residual` adds measured
   * offsets (metres, xyz per vertex) that the controls cannot express, such as a likeness from a photo.
   */
  shape(shape: BodyShape, residual?: Float32Array | null, out: Float32Array = new Float32Array(VERTS * 3)): Float32Array {
    out.set(this.positions)
    const c = this.blend(shape.macros)
    for (let k = 0; k < this.rank; k++) {
      const w = c[k]
      if (Math.abs(w) < 1e-7) continue
      const at = k * VERTS * 3
      for (let i = 0; i < out.length; i++) out[i] += this.basis[at + i] * w
    }
    for (const [id, value] of Object.entries(shape.details)) {
      const control = this.controls.get(id)
      if (control === undefined || !value) continue
      this.addSparse(value < 0 ? control : control + 1, Math.abs(value), out, 1)
    }
    let ground = 0
    for (const v of this.jointVertices.ground) ground += out[v * 3 + 1] / this.jointVertices.ground.length
    for (let v = 0; v < VERTS; v++) {
      out[v * 3] *= DM
      out[v * 3 + 1] = (out[v * 3 + 1] - ground) * DM
      out[v * 3 + 2] *= DM
    }
    if (residual) for (let i = 0; i < out.length; i++) out[i] += residual[i]
    return out
  }

  /** Adds face units to resting positions, in place. */
  express(positions: Float32Array, expression: Expression, weight = 1): Float32Array {
    const first = this.controls.size * 2
    for (const [name, value] of Object.entries(expression)) if (value) this.addSparse(first + FACE_UNITS.indexOf(name as FaceUnit), value * weight, positions, DM)
    return positions
  }

  /** Bone positions plus finger tips, toes, eye centres, ground and the top of the skull. */
  joints(positions: ArrayLike<number>): Joints {
    const joints: Joints = {}
    for (const [name, list] of Object.entries(this.jointVertices)) {
      const p: Vec3 = [0, 0, 0]
      for (const v of list) for (let c = 0; c < 3; c++) p[c] += positions[v * 3 + c] / list.length
      joints[name] = p
    }
    return joints
  }

  /** Standing height from the soles to the top of the head, in metres. */
  height(positions: ArrayLike<number>): number {
    let low = Infinity
    let high = -Infinity
    for (let v = 0; v < SKIN_VERTS; v++) {
      const y = positions[v * 3 + 1]
      if (y < low) low = y
      if (y > high) high = y
    }
    return high - low
  }

  /** The build whose standing height matches, with everything else unchanged. */
  withHeight(shape: BodyShape, metres: number): BodyShape {
    const at = (height: number) => this.height(this.shape({ ...shape, macros: { ...shape.macros, height } }))
    let low = 0
    let high = 1
    let height = shape.macros.height
    for (let i = 0; i < 12; i++) {
      height = (low + high) / 2
      const h = at(height)
      if (Math.abs(h - metres) < 0.0005) break
      if (h < metres) low = height
      else high = height
    }
    return { ...shape, macros: { ...shape.macros, height } }
  }

  /** The 478 face landmarks as xyz triples on the given positions. */
  faceLandmarks(positions: ArrayLike<number>, out: Float32Array = new Float32Array(478 * 3)): Float32Array {
    for (let i = 0; i < 478; i++)
      for (let c = 0; c < 3; c++) {
        let s = 0
        for (let k = 0; k < 3; k++) s += this.faceWeights[i * 3 + k] * positions[this.faceIds[i * 3 + k] * 3 + c]
        out[i * 3 + c] = s
      }
    return out
  }

  subset(vertices: ArrayLike<number>): BodySubset {
    const n = vertices.length
    const place = new Map<number, number[]>()
    for (let i = 0; i < n; i++) place.set(vertices[i], [...(place.get(vertices[i]) ?? []), i])
    const base = new Float32Array(n * 3)
    const basis = new Float32Array(this.rank * n * 3)
    for (let i = 0; i < n; i++)
      for (let c = 0; c < 3; c++) {
        base[i * 3 + c] = this.positions[vertices[i] * 3 + c] * DM
        for (let k = 0; k < this.rank; k++) basis[(k * n + i) * 3 + c] = this.basis[(k * VERTS + vertices[i]) * 3 + c] * DM
      }
    const cache = new Map<number, Float32Array>()
    const sparse = (shape: number) => {
      let dense = cache.get(shape)
      if (!dense) {
        dense = new Float32Array(n * 3)
        for (let i = this.sparseStart[shape]; i < this.sparseStart[shape + 1]; i++)
          for (const at of place.get(this.sparseIndex[i]) ?? []) for (let c = 0; c < 3; c++) dense[at * 3 + c] = this.sparseDelta[i * 3 + c] * DM
        cache.set(shape, dense)
      }
      return dense
    }
    const first = this.controls.size * 2
    const control = (id: string, side: -1 | 1) => sparse(this.controls.get(id)! + (side < 0 ? 0 : 1))
    const unit = (name: FaceUnit) => sparse(first + FACE_UNITS.indexOf(name))
    return {
      vertices,
      control,
      unit,
      evaluate: (shape, units, out: Float32Array = new Float32Array(n * 3)) => {
        out.set(base)
        const add = (row: Float32Array, w: number) => {
          for (let i = 0; i < out.length; i++) out[i] += row[i] * w
        }
        this.blend(shape.macros).forEach((w, k) => Math.abs(w) > 1e-7 && add(basis.subarray(k * n * 3, (k + 1) * n * 3), w))
        for (const [id, value] of Object.entries(shape.details)) if (value) add(control(id, value < 0 ? -1 : 1), Math.abs(value))
        if (units) for (const [name, value] of Object.entries(units)) if (value) add(unit(name as FaceUnit), value)
        return out
      },
    }
  }
}
