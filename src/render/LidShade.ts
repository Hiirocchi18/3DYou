import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, MultiplyBlending, type Mesh, type MeshBasicNodeMaterial } from 'three/webgpu'
import { attribute, vec4 } from 'three/tsl'
import { buildEyeOcclusionNodeMaterial } from '@vendor/charbaby/web/charbaby-materials-webgpu.js'
import { corneaAt, IRIS, IRIS_SIZE, lidShade, SHADED } from '@/body/eyes'
import { smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import type { LidCurves } from './lids'

const COLUMNS = 25
/** Where the rows lie between the visible edges of the upper and the lower lid. One more row hides below either lid. */
const ACROSS = [0, 0.06, 0.15, 0.28, 0.44, 0.62, 0.8, 0.93, 1]
const ROWS = ACROSS.length + 2

interface Ball {
  centre: Vec3
  radius: number
  mesh: Mesh
}

/** The shade that lids and lashes cast on the eyeballs: a sheet over each opening, laid out anew whenever the lids move. */
export class LidShade {
  readonly geometry = new BufferGeometry()
  readonly material: MeshBasicNodeMaterial
  private readonly positions = new Float32Array(2 * COLUMNS * ROWS * 3)
  private readonly strength = new Float32Array(2 * COLUMNS * ROWS)
  /** Visible edges of both lids, seen from the front. */
  private readonly edges = [new Float64Array(COLUMNS * 2), new Float64Array(COLUMNS * 2)]

  constructor() {
    const { geometry, positions, strength } = this
    const uvs = new Float32Array(strength.length * 2)
    const index: number[] = []
    for (let i = 0; i < strength.length; i++) {
      const row = i % ROWS
      const column = Math.floor(i / ROWS) % COLUMNS
      uvs[i * 2] = column / (COLUMNS - 1)
      uvs[i * 2 + 1] = 1 - row / (ROWS - 1)
      if (column < COLUMNS - 1 && row < ROWS - 1) index.push(i, i + 1, i + ROWS + 1, i, i + ROWS + 1, i + ROWS)
    }
    geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage))
    geometry.setAttribute('normal', new BufferAttribute(Float32Array.from(positions, (_, i) => (i % 3 === 2 ? 1 : 0)), 3))
    geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
    geometry.setAttribute('strength', new BufferAttribute(strength, 1).setUsage(DynamicDrawUsage))
    geometry.setIndex(index)
    const material = buildEyeOcclusionNodeMaterial({ name: 'Eye shade' }, {})
    // takes light away, whatever lies below: a colour of its own would shine on a dark iris in the shade
    material.blending = MultiplyBlending
    material.premultipliedAlpha = true
    material.colorNode = vec4(...SHADED, 1)
    material.opacityNode = attribute<'float'>('strength', 'float')
    material.side = DoubleSide
    this.material = material
  }

  place(lids: LidCurves, balls: readonly Ball[]): void {
    const { positions, strength, edges } = this
    const at: Vec3 = [0, 0, 0]
    let i = 0
    for (let s = 0; s < 2; s++) {
      const { centre, radius, mesh } = balls[s]
      const millimetres = IRIS_SIZE / (IRIS * radius)
      const e = mesh.matrix.elements
      for (const lower of [0, 1] as const)
        for (let c = 0; c < COLUMNS; c++) {
          const t = lids.along(s, lower, c / (COLUMNS - 1))
          let best = lower ? -Infinity : Infinity
          // of the edge of a lid, that part ends the view which covers most of the eye
          for (const ring of [1.75, 2.4, 3]) {
            lids.onLid(s, ring, t, at)
            if (lower ? at[1] <= best : at[1] >= best) continue
            best = at[1]
            edges[lower][c * 2] = at[0] - centre[0]
            edges[lower][c * 2 + 1] = at[1] - centre[1]
          }
        }
      for (let c = 0; c < COLUMNS; c++) {
        const share = c / (COLUMNS - 1)
        // the inner corner lies open
        const above = 0.5 + 0.5 * smoothstep(0, 0.16, share)
        for (let r = 0; r < ROWS; r++, i++) {
          const hidden = r === 0 || r === ROWS - 1
          let x: number
          let y: number
          let taken: number
          if (hidden) {
            lids.onLid(s, 1.2, lids.along(s, r ? 1 : 0, share), at)
            x = at[0] - centre[0]
            y = at[1] - centre[1]
            taken = r ? lidShade(Infinity, 0) : lidShade(0, Infinity)
          } else {
            const k = ACROSS[r - 1]
            x = edges[0][c * 2] * (1 - k) + edges[1][c * 2] * k
            y = edges[0][c * 2 + 1] * (1 - k) + edges[1][c * 2 + 1] * k
            taken = lidShade(millimetres * distance(edges[0], x, y), millimetres * distance(edges[1], x, y))
          }
          strength[i] = taken * above
          // just above ball and cornea, so that the sheet does not cut through them
          let far = radius * 1.012 + 0.00025
          let z = 0
          for (let k = 0; k < 2; k++) {
            z = Math.sqrt(Math.max(1e-8, far * far - x * x - y * y))
            const cos = (x * e[8] + y * e[9] + z * e[10]) / (radius * Math.hypot(x, y, z))
            far = radius * (1.012 + corneaAt(cos)) + 0.00025
          }
          positions[i * 3] = centre[0] + x
          positions[i * 3 + 1] = centre[1] + y
          positions[i * 3 + 2] = centre[2] + z
        }
      }
    }
    this.geometry.attributes.position.needsUpdate = true
    this.geometry.attributes.strength.needsUpdate = true
  }
}

/** Distance from a point to a line through a list of points. */
function distance(line: Float64Array, x: number, y: number): number {
  let least = Infinity
  for (let i = 0; i < line.length - 2; i += 2) {
    const [ax, ay] = [line[i], line[i + 1]]
    const [dx, dy] = [line[i + 2] - ax, line[i + 3] - ay]
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
    least = Math.min(least, Math.hypot(x - ax - t * dx, y - ay - t * dy))
  }
  return least
}
