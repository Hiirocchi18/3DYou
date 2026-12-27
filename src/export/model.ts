/**
 * The avatar between the stage and a file: plain arrays that every writer understands. Built on the main
 * thread (collect.ts), turned into files in a worker.
 */
import { BONES, TWISTS } from '@/body/skeleton'
import type { Quat, Vec3 } from '@/core/vec'

export interface ModelImage {
  name: string
  mime: 'image/jpeg' | 'image/png'
  width: number
  height: number
  bytes: Uint8Array<ArrayBuffer>
}

export interface ModelMaterial {
  name: string
  /** Linear RGB and opacity, multiplied with the colour picture. */
  color: [number, number, number, number]
  roughness: number
  metalness: number
  /** Indices into Model.images. Pictures start at the top, as glTF and all other formats want them. */
  colorMap: number | null
  normalMap: number | null
  /** Red: occlusion, green: roughness, blue: metal. */
  surfaceMap: number | null
  alpha: 'opaque' | 'mask' | 'blend'
  twoSided: boolean
  /** Thin clear layer: strength and roughness. */
  coat: [number, number] | null
  /** Rim of fibres: linear RGB and roughness. */
  sheen: [number, number, number, number] | null
  /** Strength of reflections, 1 as usual. */
  shine: number
}

/** Offsets of the vertices that one face unit moves. */
export interface Morph {
  unit: string
  index: Uint32Array<ArrayBuffer>
  positions: Float32Array<ArrayBuffer>
  normals: Float32Array<ArrayBuffer> | null
}

export interface ModelMesh {
  name: string
  material: number
  positions: Float32Array
  normals: Float32Array
  /** v points up. */
  uvs: Float32Array | null
  /** Four per vertex: linear RGB and opacity, multiplied with the material. */
  colors: Uint8Array | null
  indices: Uint32Array
  bones: Uint16Array
  weights: Float32Array
  morphs: Morph[]
  /** Strength of each morph on the stage right now. */
  expression: number[]
}

export interface ModelJoint {
  name: string
  parent: number
  /** Inverse of the joint's world matrix at rest, column-major. */
  inverse: number[]
  rest: { t: Vec3; q: Quat }
  /** On the stage right now. */
  pose: { t: Vec3; q: Quat }
}

export interface ModelAnimation {
  name: string
  /** Seconds of each key. */
  times: Float32Array<ArrayBuffer>
  /** Place of the first joint, xyz per key. Null when only hands move. */
  hip: Float32Array<ArrayBuffer> | null
  /** Rotation per key, by joint. */
  turns: { joint: number; q: Float32Array<ArrayBuffer> }[]
  /** Strength of all shapes of a mesh per key, for cloth that moves by itself. */
  shapes?: { mesh: number; weights: Float32Array<ArrayBuffer> }[]
}

export interface Model {
  name: string
  images: ModelImage[]
  materials: ModelMaterial[]
  meshes: ModelMesh[]
  joints: ModelJoint[]
  animations: ModelAnimation[]
  /** 56 skin matrices of the pose on the stage. */
  matrices: Float32Array<ArrayBuffer>
  /** Height of the avatar above the ground, for soles below it. */
  lift: number
  /** People to name when the model is passed on. */
  credits: string[]
}

/** The 52 posed bones followed by the helpers that spread arm twist. */
export const JOINTS: readonly string[] = [...BONES, ...TWISTS.map(([name]) => name)]

export const plainMaterial = (name: string, changes: Partial<ModelMaterial> = {}): ModelMaterial => ({
  name, color: [1, 1, 1, 1], roughness: 1, metalness: 0, colorMap: null, normalMap: null, surfaceMap: null, alpha: 'opaque', twoSided: false, coat: null, sheen: null, shine: 1, ...changes,
})
