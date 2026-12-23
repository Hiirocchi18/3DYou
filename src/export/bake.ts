/**
 * Paints the materials of the stage into textures. The surface is laid out flat as its texture coordinates say
 * and drawn with the same shader graphs the stage uses, so a file shows what the person sees: make-up,
 * freckles, weave, prints and all. Works on WebGPU and WebGL 2.
 */
import { BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, NoBlending, NodeMaterial, OrthographicCamera, RenderTarget, RGBAFormat, Scene, UnsignedByteType, Vector4, type Node } from 'three/webgpu'
import { float, sRGBTransferOETF, uniform, uv, vec3, vec4 } from 'three/tsl'
import type { Stage } from '@/render'

/** Longest side of the pieces a texture is drawn in: small enough that no graphics card is busy for long. */
const TILE = 1024

/** Part of the texture plane that is painted: left, bottom, width, height. */
export type Frame = [number, number, number, number]

export interface Layers {
  /** Linear RGB. */
  color: Node<'vec3'>
  opacity?: Node<'float'>
  /** In view space of the flat layout, which is the tangent space of the surface. */
  normal?: Node<'vec3'> | null
  occlusion?: Node<'float'>
  roughness?: Node<'float'>
}

export interface BakeJob {
  /** Original texture coordinates, and other attributes the shaders ask for. */
  geometry: BufferGeometry
  layers: Layers
  frame: Frame
  width: number
  height: number
  /** Size of the picture that holds occlusion and roughness, as a share of the others. */
  surfaceShare?: number
  /** Keeps real positions for shaders that read them. They have no normal map then. */
  solid?: boolean
}

/** Pixels with the first row at the top, not yet padded at the seams. */
export interface Raw {
  width: number
  height: number
  data: Uint8Array<ArrayBuffer>
}

export interface Baked {
  /** Alpha is opacity. */
  color: Raw
  normal: Raw | null
  /** Red: occlusion, green: roughness, blue: full, for materials that are metal. */
  surface: Raw | null
}

/** Turns every triangle to the viewer in the texture plane: the mirrored half of a body would count as its inside. */
function flat({ geometry, solid }: BakeJob): BufferGeometry {
  const uvs = geometry.attributes.uv
  const from = geometry.index!
  const index = new Uint32Array(from.count)
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [from.getX(t), from.getX(t + 1), from.getX(t + 2)]
    const area = (uvs.getX(b) - uvs.getX(a)) * (uvs.getY(c) - uvs.getY(a)) - (uvs.getY(b) - uvs.getY(a)) * (uvs.getX(c) - uvs.getX(a))
    index.set(area < 0 ? [a, c, b] : [a, b, c], t)
  }
  const out = new BufferGeometry()
  for (const [name, attribute] of Object.entries(geometry.attributes)) if (name !== 'skinIndex' && name !== 'skinWeight') out.setAttribute(name, attribute)
  if (!solid) {
    const positions = new Float32Array(uvs.count * 3)
    const normals = new Float32Array(uvs.count * 3)
    for (let i = 0; i < uvs.count; i++) {
      positions[i * 3] = uvs.getX(i)
      positions[i * 3 + 1] = uvs.getY(i)
      normals[i * 3 + 2] = 1
    }
    out.setAttribute('position', new BufferAttribute(positions, 3))
    out.setAttribute('normal', new BufferAttribute(normals, 3))
  }
  out.setIndex(new BufferAttribute(index, 1))
  return out
}

export class Baker {
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera(0, 1, 1, 0, 0, 2000)
  private readonly target = new RenderTarget(TILE, TILE, { depthBuffer: false, format: RGBAFormat, type: UnsignedByteType, generateMipmaps: false })
  /** WebGL counts the rows of a target from the bottom. */
  private readonly upsideDown: boolean

  constructor(
    private readonly stage: Stage,
    private readonly signal?: AbortSignal,
  ) {
    this.upsideDown = stage.backend === 'webgl2'
    // far away in front: the eye looks at the viewer when it is painted
    this.camera.position.z = 1000
    this.camera.updateMatrixWorld()
  }

  async bake(job: BakeJob): Promise<Baked> {
    const { layers, width, height, surfaceShare = 1 } = job
    const geometry = flat(job)
    try {
      const color = await this.paint(job, geometry, vec4(sRGBTransferOETF(layers.color.clamp(0, 1)) as Node<'vec3'>, layers.opacity ?? float(1)), width, height)
      // drawn even without relief, because its alpha tells which pixels belong to the surface
      const normal = layers.normal ? await this.paint(job, geometry, vec4(layers.normal.normalize().mul(0.5).add(0.5), 1), width, height) : null
      const gloss = layers.roughness || layers.occlusion
      const surface = gloss ? await this.paint(job, geometry, vec4(vec3(layers.occlusion ?? float(1), layers.roughness ?? float(1), 1).clamp(0, 1), 1), Math.max(4, width * surfaceShare), Math.max(4, height * surfaceShare)) : null
      return { color, normal, surface }
    } finally {
      try {
        geometry.dispose()
      } catch {
        // after the graphics device was lost; the first error tells more
      }
    }
  }

  private async paint(job: BakeJob, geometry: BufferGeometry, output: Node<'vec4'>, width: number, height: number): Promise<Raw> {
    const material = new NodeMaterial()
    material.fragmentNode = output
    material.side = DoubleSide
    material.blending = NoBlending
    material.depthTest = material.depthWrite = false
    material.toneMapped = false
    const [left, bottom, wide, high] = job.frame
    const window = uniform(new Vector4())
    if (job.solid) material.vertexNode = vec4(uv().sub(window.xy).div(window.zw).mul(2).sub(1), 0.5, 1)
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    this.scene.add(mesh)
    const { camera, stage } = this
    const { renderer, light } = stage
    const data = new Uint8Array(width * height * 4)
    try {
      for (let y = 0; y < height; y += TILE)
        for (let x = 0; x < width; x += TILE) {
          this.signal?.throwIfAborted()
          // y counts from the top of the picture, the camera from the bottom
          const [w, h] = [wide * (TILE / width), high * (TILE / height)]
          camera.left = left + wide * (x / width)
          camera.right = camera.left + w
          camera.top = bottom + high * (1 - y / height)
          camera.bottom = camera.top - h
          camera.updateProjectionMatrix()
          window.value.set(camera.left, camera.bottom, w, h)
          // everything here happens before the stage can draw its next picture, so it never notices
          const before = { target: renderer.getRenderTarget(), photo: light.photo.value, clear: renderer.getClearColor(new Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear }
          // the light of a photo switches relief and gloss off
          light.photo.value = 0
          renderer.setRenderTarget(this.target)
          renderer.setClearColor(0x000000, 0)
          renderer.autoClear = true
          renderer.render(this.scene, camera)
          renderer.setRenderTarget(before.target)
          renderer.setClearColor(before.clear, before.alpha)
          renderer.autoClear = before.auto
          light.photo.value = before.photo
          const tile = (await renderer.readRenderTargetPixelsAsync(this.target, 0, 0, TILE, TILE)) as Uint8Array
          const [cols, rows] = [Math.min(TILE, width - x), Math.min(TILE, height - y)]
          for (let row = 0; row < rows; row++) {
            const at = (this.upsideDown ? TILE - 1 - row : row) * TILE * 4
            data.set(tile.subarray(at, at + cols * 4), ((y + row) * width + x) * 4)
          }
        }
    } finally {
      this.scene.remove(mesh)
      material.dispose()
    }
    return { width, height, data }
  }

  dispose(): void {
    this.target.dispose()
  }
}
