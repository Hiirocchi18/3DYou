/** Types for the vendored shader suite of charbaby (MIT), which is plain JavaScript. */
declare module '@vendor/charbaby/web/charbaby-materials-webgpu.js' {
  import type { Color, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, Side, Texture, UniformNode, Vector3 } from 'three/webgpu'

  /** What the builders read from the material they replace. */
  export interface SourceMaterial {
    name: string
    map?: Texture | null
    normalMap?: Texture | null
    roughnessMap?: Texture | null
    roughness?: number
    side?: Side
  }
  export interface LightingUniforms {
    /** World directions towards the lights. */
    keyDir: UniformNode<'vec3', Vector3>
    keyColor: UniformNode<'color', Color>
    keyStrength: UniformNode<'float', number>
    backDir: UniformNode<'vec3', Vector3>
    backColor: UniformNode<'color', Color>
    backStrength: UniformNode<'float', number>
  }
  export function buildSkinNodeMaterial(
    source: SourceMaterial,
    config: Record<string, number | number[]>,
    maps: { pbr_packed?: Texture; micro_normal?: Texture; wrinkle_mask?: Texture; wrinkle_normal?: Texture },
    lights: LightingUniforms,
  ): MeshPhysicalNodeMaterial
  export function buildEyeOcclusionNodeMaterial(source: SourceMaterial, config: { eye_occlusion_opacity?: number }): MeshBasicNodeMaterial
  export function buildTearlineNodeMaterial(source: SourceMaterial, config: { tearline_opacity?: number }): MeshPhysicalNodeMaterial
  export function buildOralNodeMaterial(source: SourceMaterial, kind: 'teeth' | 'gums' | 'tongue'): MeshPhysicalNodeMaterial
}
