import { HalfFloatType, NodeMaterial, QuadMesh, RenderTarget, type Node, type PerspectiveCamera, type Scene, type WebGPURenderer } from 'three/webgpu'
import { mix, texture, uniform } from 'three/tsl'
import { grain } from './grain'

/** Exposures in the mean of a resting view. After these nobody sees a difference. */
const MOST = 24

/** Low-discrepancy numbers between 0 and 1. */
export function halton(index: number, base: number): number {
  let [out, share] = [0, 1]
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    share /= base
    out += share * (i % base)
  }
  return out
}

/**
 * Takes the pictures of the scene. A photograph has smooth edges because each of its pixels collects light from all over its
 * area for a while. So while nothing moves, every exposure is shifted by a part of a pixel and joins the mean of those before
 * it, and whatever is dithered changes its pattern with `grain`.
 */
export class Film {
  /** Colours after the tone curve times alpha, and alpha. */
  readonly picture: Node<'vec4'>
  /** Exposures in the picture so far; 0 while something moves. */
  count = 0
  private readonly now = new RenderTarget(1, 1, { samples: 4, type: HalfFloatType })
  private means: RenderTarget[] = [0, 1].map(() => new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false }))
  private readonly before = texture(this.means[0].texture)
  private readonly weight = uniform(1)
  private readonly quad: QuadMesh
  private size: [number, number] = [1, 1]

  /** `tone` turns light times alpha into what the screen will show of it, still linear and times alpha. */
  constructor(
    private readonly renderer: WebGPURenderer,
    tone: (light: Node<'vec4'>) => Node<'vec4'>,
  ) {
    this.now.texture.name = 'Exposure'
    this.picture = mix(this.before, tone(texture(this.now.texture)), this.weight) as Node<'vec4'>
    const material = new NodeMaterial()
    material.name = 'Mean of the exposures'
    material.fragmentNode = this.picture
    material.depthTest = material.depthWrite = false
    this.quad = new QuadMesh(material)
  }

  /** Size of the pictures in pixels. */
  setSize(width: number, height: number): void {
    if (width === this.size[0] && height === this.size[1]) return
    this.size = [width, height]
    this.now.setSize(width, height)
    // the others only take memory once something stands still
    for (const mean of this.means) mean.setSize(1, 1)
    this.count = 0
  }

  /** Place of the next exposure among those that are averaged: 0 while something moves. */
  next(still: boolean): number {
    return still ? Math.min(MOST, this.count + 1) : 0
  }

  /** One exposure. `still` says that the scene is the same as in the last one. */
  expose(scene: Scene, camera: PerspectiveCamera, still: boolean): void {
    const { renderer, means } = this
    const [width, height] = this.size
    if (this.count) {
      means.reverse()
      this.before.value = means[0].texture
    }
    const n = (this.count = this.next(still))
    grain.value = n
    this.weight.value = n > 1 ? 1 / n : 1
    if (n > 1) {
      // a shifted picture plane, whatever else shapes the projection
      const { elements } = camera.projectionMatrix
      elements[8] += (2 * halton(n - 1, 2) - 1) / width
      elements[9] += (2 * halton(n - 1, 3) - 1) / height
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    }
    const target = renderer.getRenderTarget()
    renderer.setRenderTarget(this.now)
    renderer.render(scene, camera)
    if (n > 1) camera.updateProjectionMatrix()
    if (n) {
      means[1].setSize(width, height)
      renderer.setRenderTarget(means[1])
      this.quad.render(renderer)
    }
    renderer.setRenderTarget(target)
  }

  dispose(): void {
    this.now.dispose()
    for (const mean of this.means) mean.dispose()
    ;(this.quad.material as NodeMaterial).dispose()
  }
}
