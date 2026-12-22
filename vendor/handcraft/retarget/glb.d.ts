/** Types for the unmodified upstream module. Added by 3DYou, see ../ORIGIN.md. */
export interface HandAccessor { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }
export interface HandDocument {
  nodes: { name: string; translation?: number[]; rotation?: number[]; scale?: number[]; children?: number[]; mesh?: number; skin?: number }[]
  skins?: { joints: number[]; inverseBindMatrices?: number }[]
  meshes?: { primitives: { attributes: Record<string, number> }[] }[]
  animations?: { name: string; extras?: Record<string, unknown>; channels: { sampler: number; target: { node: number; path: string } }[]; samplers: { input: number; output: number }[] }[]
  accessors: HandAccessor[]
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[]
}
export interface HandBank { doc: HandDocument; bin: Uint8Array }
export interface HandCurve { node: number; times: Float32Array; values: Float32Array }
export interface HandTrack { name: string; keys: HandCurve[]; extra?: Record<string, unknown> }
export function unpack(bytes: Uint8Array | ArrayBuffer): HandBank
export function motions(bank: HandBank): Map<string, HandTrack>
