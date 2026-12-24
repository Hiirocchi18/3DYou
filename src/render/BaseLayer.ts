import { BufferAttribute, BufferGeometry, Color, DoubleSide, MeshPhysicalNodeMaterial, type Node, type SkinnedMesh } from 'three/webgpu'
import { attribute, dot, float, fwidth, mix, normalView, positionViewDirection, sin, smoothstep, uniform, uv, vec4 } from 'three/tsl'
import { SKIN_VERTS, VERTS, type BodyModel } from '@/body/BodyModel'
import { RenderSurface, refineSkin } from '@/body/surface'
import { applyStencil, vertexNormals, type Stencil } from '@/core/mesh'
import { rigged, type PoseSkeleton } from './pose'

/** Of the plain layer by itself, and below skirts, where it has to look like the inside of the skirt. */
const PLAIN = '#8a9197'
const LINING = '#1f2023'

/**
 * The plain tank top and shorts that are always there. Clothes may cover them, but nothing removes them:
 * a part is left out only where a garment lies over it.
 */
export class BaseLayer {
  readonly mesh: SkinnedMesh
  /** What the cloth is dyed with now. */
  readonly color = new Color(PLAIN)
  private readonly shell: RenderSurface
  private readonly stencil: Stencil
  private readonly points: Float32Array
  private readonly positions: Float32Array
  private readonly normals: Float32Array
  /** The skin vertex closest to each vertex of the layer. */
  private nearest: Uint16Array | null = null
  /** 1 at the hems, 0 from five edges on. */
  private readonly hem: Float32Array
  private mapped = false
  private readonly material: MeshPhysicalNodeMaterial

  constructor(
    private readonly model: BodyModel,
    skeleton: PoseSkeleton,
  ) {
    const layer = model.baseLayer
    const n = layer.a.length
    this.shell = new RenderSurface(model.tights, VERTS, { bones: model.skinBones, weights: model.skinWeights })
    this.points = new Float32Array(this.shell.pointCount * 3)
    this.stencil = { start: Uint32Array.from({ length: n + 1 }, (_, i) => i * 2), index: new Uint32Array(n * 2), weight: new Float32Array(n * 2) }
    for (let i = 0; i < n; i++) {
      this.stencil.index.set([layer.a[i], layer.b[i]], i * 2)
      this.stencil.weight.set([1 - layer.t[i] / 255, layer.t[i] / 255], i * 2)
    }
    const skin = refineSkin(this.stencil, this.shell.skin.bones, this.shell.skin.weights)
    this.positions = new Float32Array(n * 3)
    this.normals = new Float32Array(n * 3)
    this.hem = hemWeights(layer.tris, n)
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(this.positions, 3))
    geometry.setAttribute('normal', new BufferAttribute(this.normals, 3))
    // cloth coordinates in metres around the body, taken once from the average figure
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(n * 2), 2))
    geometry.setAttribute('side', new BufferAttribute(new Float32Array(n), 1))
    geometry.setAttribute('skinIndex', new BufferAttribute(Uint16Array.from(skin.bones), 4))
    geometry.setAttribute('skinWeight', new BufferAttribute(skin.weights, 4))
    geometry.setIndex(new BufferAttribute(Uint32Array.from(layer.tris), 1))
    const material = new MeshPhysicalNodeMaterial({ name: 'Base layer', side: DoubleSide })
    const at = uv()
    // fine vertical ribs, 1.1 mm wide, that fade out before they get smaller than a pixel
    const ribs = (across: Node<'float'>) => {
      const wave = across.mul(1800 * Math.PI)
      return sin(wave).mul(float(1).sub(smoothstep(0.25, 1.2, fwidth(wave))))
    }
    // counted from left to right in front and from front to back at the sides, so that none runs around the leg
    const rib = mix(ribs(at.x), ribs(at.y), smoothstep(0.62, 0.78, attribute<'float'>('side', 'float')))
    const facing = dot(normalView, positionViewDirection).abs()
    material.colorNode = vec4(uniform(this.color).mul(rib.mul(0.07).add(1)).mul(mix(float(1.15), float(1), smoothstep(0, 0.55, facing))), 1)
    material.roughness = 0.92
    material.specularIntensity = 0.4
    this.material = material
    this.mesh = rigged(geometry, material, skeleton, 'Base layer')
  }

  /** `skin` and `skinNormals` hold the smooth skin; their first entries belong to the base vertices. */
  setBody(rest: Float32Array, skin: Float32Array, skinNormals: Float32Array): void {
    this.shell.points(rest, this.points)
    applyStencil(this.stencil, this.points, 3, this.positions)
    this.nearest ??= nearestSkin(this.positions, skin)
    this.hug(this.nearest, skin, skinNormals)
    vertexNormals(this.positions, this.model.baseLayer.tris, this.normals)
    const { geometry } = this.mesh
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.normal.needsUpdate = true
    if (!this.mapped) {
      this.mapped = true
      const uvs = geometry.attributes.uv.array as Float32Array
      const side = geometry.attributes.side.array as Float32Array
      for (let i = 0; i < uvs.length / 2; i++) {
        uvs[i * 2] = this.positions[i * 3]
        uvs[i * 2 + 1] = this.positions[i * 3 + 2]
        side[i] = Math.abs(this.normals[i * 3])
      }
      geometry.attributes.side.needsUpdate = true
      geometry.attributes.uv.needsUpdate = true
    }
  }

  /** Hems lie on the skin like elastic ones do; elsewhere the cloth keeps its distance. */
  private hug(nearest: Uint16Array, skin: Float32Array, normals: Float32Array): void {
    const { hem, positions: p } = this
    for (let i = 0; i < hem.length; i++) {
      if (!hem[i]) continue
      const v = nearest[i] * 3
      const height = (p[i * 3] - skin[v]) * normals[v] + (p[i * 3 + 1] - skin[v + 1]) * normals[v + 1] + (p[i * 3 + 2] - skin[v + 2]) * normals[v + 2]
      const excess = Math.max(0, height - 0.0022) * hem[i]
      for (let c = 0; c < 3; c++) p[i * 3 + c] -= normals[v + c] * excess
    }
  }

  /** Leaves out what clothes cover, and returns which skin vertices the remaining layer hides. Below a skirt it shows only from far down. */
  cover(covers: { top: boolean; bottom: boolean }, hides: Uint8Array, skirt = false): Uint8Array {
    this.color.set(skirt ? LINING : PLAIN)
    const { tris, part, hidden } = this.model.baseLayer
    const near = this.nearest
    const kept: number[] = []
    for (let t = 0; t < part.length; t++) {
      if (part[t] ? covers.top : covers.bottom) continue
      if (near && hides[near[tris[t * 3]]] && hides[near[tris[t * 3 + 1]]] && hides[near[tris[t * 3 + 2]]]) continue
      kept.push(tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2])
    }
    this.mesh.geometry.setIndex(new BufferAttribute(Uint32Array.from(kept), 1))
    this.mesh.visible = kept.length > 0
    // a skin vertex may go when every face around it lies under the layer
    const under = new Uint8Array(SKIN_VERTS).fill(1)
    const { quads } = this.model
    for (let f = 0; f < hidden.length; f++) {
      const gone = (hidden[f] === 1 && !covers.top) || (hidden[f] === 2 && !covers.bottom)
      if (!gone) for (let k = 0; k < 4; k++) under[quads[f * 4 + k]] = 0
    }
    // some skin stays below the hems, or one would look into an empty figure there
    for (let ring = 0; ring < 2; ring++) {
      const before = under.slice()
      for (let f = 0; f < quads.length; f += 4) {
        if (before[quads[f]] && before[quads[f + 1]] && before[quads[f + 2]] && before[quads[f + 3]]) continue
        for (let k = 0; k < 4; k++) under[quads[f + k]] = 0
      }
    }
    return under
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}

/** Closest skin vertex for each point, through a grid of 3 cm cells. */
function nearestSkin(points: Float32Array, rest: Float32Array): Uint16Array {
  const CELL = 0.03
  const grid = new Map<number, number[]>()
  const key = (x: number, y: number, z: number) => (Math.floor(x / CELL) + 64) * 65536 + (Math.floor(y / CELL) + 8) * 256 + Math.floor(z / CELL) + 64
  for (let v = 0; v < SKIN_VERTS; v++) {
    const k = key(rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2])
    const list = grid.get(k)
    if (list) list.push(v)
    else grid.set(k, [v])
  }
  const out = new Uint16Array(points.length / 3)
  for (let i = 0; i < out.length; i++) {
    const [x, y, z] = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]
    let best = Infinity
    for (let r = 1; r < 5 && best === Infinity; r++)
      for (let dx = -r; dx <= r; dx++)
        for (let dy = -r; dy <= r; dy++)
          for (let dz = -r; dz <= r; dz++)
            for (const v of grid.get(key(x + dx * CELL, y + dy * CELL, z + dz * CELL)) ?? []) {
              const d = (rest[v * 3] - x) ** 2 + (rest[v * 3 + 1] - y) ** 2 + (rest[v * 3 + 2] - z) ** 2
              if (d < best) {
                best = d
                out[i] = v
              }
            }
  }
  return out
}

/** Weight per vertex by its number of edges to the border of the mesh, 0 from five edges on. */
function hemWeights(tris: ArrayLike<number>, count: number): Float32Array {
  const edges = new Map<number, number>()
  for (let t = 0; t < tris.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = tris[t + k]
      const b = tris[t + ((k + 1) % 3)]
      const key = Math.min(a, b) * 65536 + Math.max(a, b)
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  const steps = new Uint8Array(count).fill(255)
  for (const [key, uses] of edges) if (uses === 1) steps[Math.floor(key / 65536)] = steps[key % 65536] = 0
  for (let ring = 1; ring < 5; ring++)
    for (const key of edges.keys()) {
      const a = Math.floor(key / 65536)
      const b = key % 65536
      if (steps[a] === ring - 1 && steps[b] > ring) steps[b] = ring
      if (steps[b] === ring - 1 && steps[a] > ring) steps[a] = ring
    }
  return Float32Array.from(steps, (s) => (s > 4 ? 0 : 1 - s / 5))
}
