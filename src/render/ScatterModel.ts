import { PhysicalLightingModel, type LightingModelDirectInput, type LightingModelReflectedLight, type Node, type NodeBuilder } from 'three/webgpu'
import { diffuseContribution, dot, float, Fn, mix, normalView, normalViewGeometry, pow, sqrt, vec3 } from 'three/tsl'

/**
 * Physical shading whose diffuse part bleeds around the edge of the light, as in skin: light entering near
 * the terminator comes out a few millimetres further on, red the farthest. `width` is that distance over the
 * radius of curvature, per colour channel. Relief is blurred by the same process, so red sees the smooth
 * surface and blue the detailed one. Follows the idea of pre-integrated skin (Penner), with a closed form.
 */
export class ScatterModel extends PhysicalLightingModel {
  constructor(
    private readonly width: Node<'vec3'>,
    layers: { clearcoat: boolean; sheen: boolean },
    /** Share of ambient light that arrives, per channel. */
    private readonly occlusion: Node<'vec3'> | null = null,
  ) {
    super(layers.clearcoat, layers.sheen)
  }

  override direct(input: LightingModelDirectInput, builder: NodeBuilder): void {
    const { reflectedLight } = input
    const lightDirection = input.lightDirection as Node<'vec3'>
    const lightColor = input.lightColor as Node<'vec3'>
    // the parent still computes every specular layer; its hard diffuse term goes nowhere
    const unused = vec3(0).toVar()
    super.direct({ ...input, reflectedLight: { ...reflectedLight, directDiffuse: unused } }, builder)
    const smooth = dot(normalViewGeometry, lightDirection)
    const rough = dot(normalView, lightDirection)
    const cosine = vec3(mix(rough, smooth, 0.7), mix(rough, smooth, 0.35), mix(rough, smooth, 0.12))
    const w = this.width
    // a blurred max(0, x), scaled so that skin facing the light keeps its colour
    const lit = cosine.add(sqrt(cosine.mul(cosine).add(w.mul(w)))).div(sqrt(w.mul(w).add(1)).add(1))
    ;(reflectedLight.directDiffuse as unknown as { addAssign(v: Node<'vec3'>): void }).addAssign(lit.mul(lightColor).mul(diffuseContribution).div(Math.PI).mul(0.96))
  }

  override ambientOcclusion(builder: NodeBuilder): void {
    if (!this.occlusion) return super.ambientOcclusion(builder)
    const { reflectedLight } = (builder as unknown as { context: { reflectedLight: LightingModelReflectedLight } }).context
    type Target = { mulAssign(v: Node): void } | null
    ;(reflectedLight.indirectDiffuse as unknown as Target)?.mulAssign(this.occlusion)
    ;(reflectedLight.indirectSpecular as unknown as Target)?.mulAssign(this.occlusion.g)
    const layers = this as unknown as { clearcoatSpecularIndirect: Target; sheenSpecularIndirect: Target }
    layers.clearcoatSpecularIndirect?.mulAssign(this.occlusion.g)
    layers.sheenSpecularIndirect?.mulAssign(this.occlusion.g)
  }
}

/** Shadows on skin have a warm rim: red light travels under the edge. Use as material.receivedShadowNode. */
export const warmShadow = (amount: Node<'float'>) =>
  Fn(([shadow]: [Node<'float'>]) => {
    const s = shadow.clamp(0, 1)
    return mix(vec3(s), vec3(pow(s, float(0.5)), pow(s, float(0.86)), s), amount)
  })
