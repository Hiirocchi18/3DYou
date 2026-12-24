import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, MeshPhysicalNodeMaterial } from 'three/webgpu'
import { cameraProjectionMatrix, clamp, max, normalLocal, positionLocal, positionView, screenSize, uniform, uv, varying, vec4 } from 'three/tsl'
import type { Vec3 } from '@/core/vec'
import type { LidCurves } from './lids'
import { random } from './textures'

const UPPER = 130
const LOWER = 64
const RINGS = 6
/** Neighbouring hairs lean towards each other in small tufts of about so many. */
const TUFT = 3.4

/** Eyelashes hair by hair, rooted on the lids and laid out anew whenever these move. */
export class Lashes {
  readonly geometry: BufferGeometry
  readonly material: MeshPhysicalNodeMaterial
  readonly color = uniform(new Color('#0f0a08'))
  /** 1 is natural. */
  length = 1
  /** How long, thick and dense they are, from hardly any to a dark line along the lid. A half is usual. */
  fullness = 0.5
  private readonly positions: Float32Array
  private readonly normals: Float32Array
  private readonly seeds: Float32Array

  constructor() {
    const hairs = (UPPER + LOWER) * 2
    const positions = new Float32Array(hairs * RINGS * 3 * 3)
    const normals = new Float32Array(positions.length)
    const index = new Uint16Array(hairs * (RINGS - 1) * 18)
    const next = random(23)
    this.seeds = Float32Array.from({ length: hairs * 4 }, () => next())
    let n = 0
    for (let h = 0; h < hairs; h++)
      for (let r = 0; r < RINGS - 1; r++)
        for (let k = 0; k < 3; k++) {
          const a = (h * RINGS + r) * 3 + k
          const b = (h * RINGS + r) * 3 + ((k + 1) % 3)
          index[n++] = a
          index[n++] = b
          index[n++] = b + 3
          index[n++] = a
          index[n++] = b + 3
          index[n++] = a + 3
        }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage))
    geometry.setAttribute('normal', new BufferAttribute(normals, 3).setUsage(DynamicDrawUsage))
    geometry.setIndex(new BufferAttribute(index, 1))
    // hairs thinner than a pixel would break up into dots: they are widened to one and get lighter instead
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array((positions.length / 3) * 2), 2).setUsage(DynamicDrawUsage))
    const material = new MeshPhysicalNodeMaterial({ name: 'Lashes', side: DoubleSide, transparent: true, depthWrite: false })
    const radius = uv().x
    const pixel = positionView.z.negate().div(cameraProjectionMatrix.mul(vec4(0, 1, 0, 0)).y.mul(screenSize.y))
    const wide = max(radius, pixel.mul(0.85))
    material.positionNode = positionLocal.add(normalLocal.mul(wide.sub(radius)))
    material.opacityNode = varying(clamp(radius.div(wide).mul(1.25), 0, 1))
    material.colorNode = vec4(this.color, 1)
    material.roughness = 0.5
    material.specularIntensity = 0.35
    this.positions = positions
    this.normals = normals
    this.geometry = geometry
    this.material = material
  }

  /** `centres` are those of the two eyeballs. */
  place(lids: LidCurves, centres: readonly Vec3[]): void {
    const { positions, normals, seeds, fullness } = this
    const radii = this.geometry.attributes.uv.array as Float32Array
    const root: Vec3 = [0, 0, 0]
    const before: Vec3 = [0, 0, 0]
    const after: Vec3 = [0, 0, 0]
    let h = 0
    let w = 0
    for (let s = 0; s < 2; s++) {
      const centre = centres[s]
      const mirror = s === 0 ? 1 : -1
      for (const [count, upper] of [
        [UPPER, true],
        [LOWER, false],
      ] as const)
        for (let i = 0; i < count; i++, h++) {
          const s0 = seeds[h * 4]
          const s1 = seeds[h * 4 + 1]
          const s2 = seeds[h * 4 + 2]
          const s3 = seeds[h * 4 + 3]
          const u = (i + s0) / count // 0 inner to 1 outer corner
          const from = upper ? 0.07 + u * 0.92 : 0.2 + u * 0.76
          const t = lids.along(s, upper ? 0 : 1, from)
          // two or three uneven rows
          lids.onLid(s, 2.75 + s1 * 0.75, t, root)
          lids.onLid(s, 3, t - 0.02, before)
          lids.onLid(s, 3, t + 0.02, after)
          // frame at the root: along the lid towards the outer corner, out of the eye, and up
          const sign = upper ? 1 : -1
          let tx = (after[0] - before[0]) * sign
          let ty = (after[1] - before[1]) * sign
          let tz = (after[2] - before[2]) * sign
          let l = Math.hypot(tx, ty, tz) || 1
          tx /= l
          ty /= l
          tz /= l
          let ox = root[0] - centre[0]
          let oy = root[1] - centre[1]
          let oz = root[2] - centre[2]
          l = Math.hypot(ox, oy, oz) || 1
          ox /= l
          oy /= l
          oz /= l
          // "up" leaves the lid margin at a right angle to both
          let ux = (ty * oz - tz * oy) * mirror * sign
          let uy = (tz * ox - tx * oz) * mirror * sign
          let uz = (tx * oy - ty * ox) * mirror * sign
          const away = upper ? 1 : -1
          if (uy * away < 0 && Math.abs(uy) > 0.05) {
            ux = -ux
            uy = -uy
            uz = -uz
          }
          // the hairs of a tuft meet at its middle, a little before their tips
          const tuft = Math.floor((i + 0.6 * s0) / TUFT)
          const chance = seeds[(tuft * 7 + s * 31 + (upper ? 0 : 13)) % seeds.length]
          const gather = ((tuft + 0.5) * TUFT - i - s0) / TUFT
          // longest in the outer third, short at the inner corner; young hairs between the grown ones
          const shape = upper ? 0.42 + 0.58 * Math.sin(Math.PI * Math.min(1, 0.1 + u * 0.72)) : 0.55 + 0.45 * Math.sin(Math.PI * (0.1 + 0.8 * u))
          const grown = s2 < 0.22 ? 0.45 + s3 * 0.3 : 0.8 + s2 * 0.25
          const size = (upper ? 0.0066 + 0.003 * fullness : 0.0031 + 0.0016 * fullness) * shape * grown * this.length
          const lean = (u - 0.36) * (upper ? 1.15 : 0.8) + (chance - 0.5) * 0.34 + (s3 - 0.5) * 0.2
          // they leave the lid forwards and a little down, and then curve up
          const rise = (upper ? -0.72 + u * 0.1 : -0.12) + (s1 - 0.5) * 0.24
          const curl = (upper ? 1.18 : 0.8) + (chance - 0.5) * 0.3
          const thick = (upper ? 0.00003 : 0.000024) * (0.6 + 0.8 * fullness) * (s2 < 0.22 ? 0.7 : 1)
          let px = root[0]
          let py = root[1]
          let pz = root[2]
          for (let r = 0; r < RINGS; r++) {
            const a = r / (RINGS - 1)
            const angle = rise + curl * a * (0.35 + 0.65 * a)
            const c = Math.cos(angle)
            const e = Math.sin(angle)
            const side = lean + gather * 0.5 * a
            let dx = ox * c + ux * e + tx * side
            let dy = oy * c + uy * e + ty * side
            let dz = oz * c + uz * e + tz * side
            l = Math.hypot(dx, dy, dz) || 1
            dx /= l
            dy /= l
            dz /= l
            if (r > 0) {
              const step = size / (RINGS - 1)
              px += dx * step
              py += dy * step
              pz += dz * step
            }
            const radius = thick * (1 - a * a * 0.8) * (1 + (upper ? 3.2 : 0.8) * fullness * Math.max(0, 1 - 4 * a))
            // two directions across the hair
            const bx = dy * tz - dz * ty
            const by = dz * tx - dx * tz
            const bz = dx * ty - dy * tx
            for (let k = 0; k < 3; k++) {
              radii[(w / 3) * 2] = radius
              const cos = [1, -0.5, -0.5][k]
              const sin = [0, 0.866, -0.866][k]
              const nx = tx * cos + bx * sin
              const ny = ty * cos + by * sin
              const nz = tz * cos + bz * sin
              normals[w] = nx
              positions[w++] = px + nx * radius
              normals[w] = ny
              positions[w++] = py + ny * radius
              normals[w] = nz
              positions[w++] = pz + nz * radius
            }
          }
        }
    }
    this.geometry.attributes.position.needsUpdate = true
    this.geometry.attributes.normal.needsUpdate = true
    this.geometry.attributes.uv.needsUpdate = true
  }
}
