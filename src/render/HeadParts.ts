import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, Matrix4, Mesh, MeshPhysicalNodeMaterial, type Node, type Texture } from 'three/webgpu'
import { clamp, float, mix, normalViewGeometry, positionLocal, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl'
import { buildOralNodeMaterial, buildTearlineNodeMaterial } from '@vendor/charbaby/web/charbaby-materials-webgpu.js'
import type { AvatarSpec } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { eyeOf, SIDES } from '@/body/eyes'
import type { Pack } from '@/core/pack'
import type { Vec3 } from '@/core/vec'
import type { BodySurface } from './BodySurface'
import { BoundMesh } from './BoundMesh'
import { eyeGeometry, EyeMaterial } from './eyes'
import type { HeadPackData } from './headPack'
import { Lashes } from './Lashes'
import { LidCurves } from './lids'
import { LidShade } from './LidShade'
import type { LightUniforms } from './lightUniforms'

export interface HeadAssets {
  pack: Pack<HeadPackData>
  teeth: Texture
  tongue: Texture
  brows: Texture
  eye: Texture
}

/** Points along each lower lid that the line of tears follows. */
const LID_STEPS = 24
const TEAR_ROWS = 5
/** Light behind the lips, and on the eyes apart from the shade of the lids, when nothing was measured. */
const HALF: Vec3 = [0.55, 0.52, 0.5]
const OPEN: Vec3 = [0.52, 0.46, 0.42]
/**
 * Everything in and around the eyes and the mouth. All of it hangs on the head bone: jaw, lids and lips move
 * by face units, which are already part of the vertex positions these parts are bound to.
 */
export class HeadParts {
  readonly group = new Group()
  /** Brows drawn as cards. Hidden when the skin texture has brows of its own. */
  readonly brows = new Group()
  private readonly teeth: BoundMesh
  private readonly tongue: BoundMesh
  private readonly browMeshes: { bound: BoundMesh; mesh: Mesh }[] = []
  private readonly eyes: { mesh: Mesh; material: EyeMaterial; centre: Vec3; radius: number }[] = []
  private readonly lids: LidCurves
  private readonly lashes = new Lashes()
  private readonly centres: Vec3[] = []
  private readonly tear: { geometry: BufferGeometry; positions: Float32Array; normals: Float32Array }
  private readonly shade = new LidShade()
  private readonly browColor = uniform(new Color('#3a271b'))
  private readonly browAmount = uniform(1)
  private readonly materials: MeshPhysicalNodeMaterial[] = []
  private readonly matrix = new Matrix4()
  private readonly live: Float32Array
  private brow = 0
  private measured = false
  private closed = 0

  constructor(
    private readonly model: BodyModel,
    surface: BodySurface,
    assets: HeadAssets,
    light: LightUniforms,
  ) {
    this.live = surface.live
    const { pack } = assets
    this.lids = new LidCurves(pack, surface.points)
    this.group.matrixAutoUpdate = false
    this.group.name = 'Head parts'

    // --- mouth ---
    this.teeth = new BoundMesh(pack, 'teeth')
    this.tongue = new BoundMesh(pack, 'tongue')
    const depth = varying(positionLocal.z)
    for (const [bound, map, kind] of [
      [this.teeth, assets.teeth, 'teeth'],
      [this.tongue, assets.tongue, 'tongue'],
    ] as const) {
      const material = buildOralNodeMaterial({ name: kind, map, side: DoubleSide }, kind)
      const at = texture(map, uv())
      // the painted teeth are grey with heavy shadows; gums are told apart by their red
      const gum = smoothstep(0.03, 0.12, at.r.sub(at.g))
      const enamel = mix(vec3(0.42, 0.33, 0.23), vec3(0.72, 0.65, 0.54), smoothstep(0.08, 0.6, at.g))
      const flesh = mix(at.rgb.mul(vec3(1.05, 0.75, 0.75)), vec3(0.42, 0.13, 0.12), 0.45)
      const base = kind === 'teeth' ? mix(enamel, flesh, gum) : mix(at.rgb, vec3(0.62, 0.24, 0.22), 0.55)
      // little light gets past the lips
      const inside = mix(float(0.22), float(1), smoothstep(-0.046, -0.012, depth.sub(this.mouthFront))).mul(this.gape)
      const shaded = mix(vec3(inside.mul(inside), inside.mul(inside).mul(0.6), inside.mul(inside).mul(0.6)), vec3(inside), inside)
      material.map = null
      material.colorNode = vec4(base.mul(shaded).mul(mix(vec3(1), this.mouthShade, light.photo)), 1)
      material.aoNode = inside
      if (kind === 'teeth') {
        material.roughnessNode = mix(float(0.16), float(0.35), gum)
        material.clearcoatNode = inside.mul(0.6)
        material.specularIntensityNode = inside
      } else {
        material.roughnessNode = float(0.4)
        material.specularIntensityNode = inside.mul(0.8)
      }
      this.add(bound.geometry, material, kind)
    }

    // --- brows ---
    const browUv = uv()
    pack.data.brows.forEach(({ id }, i) => {
      const bound = new BoundMesh(pack, id)
      const material = new MeshPhysicalNodeMaterial({ name: 'Brows', transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
      const cell = vec2(browUv.x.add(i % 3).div(3), browUv.y.add(i < 3 ? 1 : 0).div(2))
      const coverage = texture(assets.brows, cell).r
      material.colorNode = vec4(this.browColor.mul(mix(float(0.75), float(1.2), coverage)), 1)
      // the card stands off the skin a little: without the fade its edge shows beside a face in profile
      const facing = smoothstep(0.02, 0.3, normalViewGeometry.z)
      material.opacityNode = clamp(coverage.mul(this.browAmount).mul(1.15).mul(facing), 0, 0.97)
      material.roughnessNode = float(0.55)
      material.specularIntensityNode = coverage.mul(0.4)
      const mesh = this.add(bound.geometry, material, 'brows', this.brows)
      mesh.renderOrder = 2
      mesh.castShadow = false
      mesh.visible = i === 0
      this.browMeshes.push({ bound, mesh })
    })
    this.group.add(this.brows)

    // --- eyes ---
    const ball = eyeGeometry()
    for (const s of [0, 1]) {
      const material = new EyeMaterial(assets.eye, light, s === 0 ? 1 : -1)
      const mesh = this.add(ball, material, 'eye')
      mesh.matrixAutoUpdate = false
      mesh.castShadow = false
      this.centres.push([0, 0, 0])
      this.eyes.push({ mesh, material, centre: this.centres[s], radius: 0.015 })
    }
    this.add(this.lashes.geometry, this.lashes.material, 'lashes').renderOrder = 3
    this.tear = this.buildTear()
    const shade = this.add(this.shade.geometry, this.shade.material, 'eye shade')
    shade.renderOrder = 0.5
    shade.receiveShadow = false
  }

  private readonly mouthFront = uniform(0.1)
  /** Light that gets in between the lips: next to none until they part by a few millimetres. */
  private readonly gape = uniform(1)
  /** Share of the light that gets past the lips in the photo. */
  private readonly mouthShade = uniform(new Color(...HALF))

  private add(geometry: BufferGeometry, material: Mesh['material'], name: string, parent: Group = this.group): Mesh {
    const mesh = new Mesh(geometry, material)
    mesh.name = name
    mesh.frustumCulled = false
    mesh.castShadow = false
    mesh.receiveShadow = true
    parent.add(mesh)
    if (material instanceof MeshPhysicalNodeMaterial) this.materials.push(material)
    return mesh
  }

  // --- tears ---

  private strip(columns: number, rows: number) {
    const count = columns * rows * 2
    const positions = new Float32Array(count * 3)
    const normals = new Float32Array(count * 3)
    const uvs = new Float32Array(count * 2)
    const index: number[] = []
    for (let s = 0; s < 2; s++)
      for (let c = 0; c < columns; c++)
        for (let r = 0; r < rows; r++) {
          const i = (s * columns + c) * rows + r
          uvs[i * 2] = c / (columns - 1)
          uvs[i * 2 + 1] = r / (rows - 1)
          if (c < columns - 1 && r < rows - 1) index.push(i, i + 1, i + rows + 1, i, i + rows + 1, i + rows)
        }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage))
    geometry.setAttribute('normal', new BufferAttribute(normals, 3).setUsage(DynamicDrawUsage))
    geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
    geometry.setIndex(index)
    return { geometry, positions, normals }
  }

  /** The line of tears on the lower lid: a tiny concave fillet between lid and eyeball that catches light. */
  private buildTear() {
    const strip = this.strip(LID_STEPS + 1, TEAR_ROWS)
    const material = buildTearlineNodeMaterial({ name: 'Tears' }, { tearline_opacity: 0.5 })
    material.side = DoubleSide
    material.roughness = 0.12
    material.clearcoat = 0
    material.opacityNode = (material.opacityNode as Node<'float'>).mul(float(1).sub(smoothstep(0, 1, uv().y)))
    const mesh = this.add(strip.geometry, material, 'tears')
    mesh.renderOrder = 1
    mesh.receiveShadow = false
    return strip
  }

  private placeTears(): void {
    const { positions, normals } = this.tear
    const lid: Vec3 = [0, 0, 0]
    let w = 0
    for (let s = 0; s < 2; s++) {
      const { centre, radius } = this.eyes[s]
      for (let c = 0; c <= LID_STEPS; c++) {
        const t = this.lids.along(s, 1, 0.03 + (c / LID_STEPS) * 0.94)
        this.lids.onLid(s, 1.75, t, lid)
        const d: Vec3 = [lid[0] - centre[0], lid[1] - centre[1], lid[2] - centre[2]]
        const l = Math.hypot(...d)
        const thin = Math.sin((Math.PI * c) / LID_STEPS) ** 0.5
        for (let r = 0; r < TEAR_ROWS; r++) {
          const a = r / (TEAR_ROWS - 1)
          // from the lid rim upwards on to the ball
          const up = a * 0.00062 * thin
          const x = d[0] / l
          const y = d[1] / l + up / radius
          const z = d[2] / l
          const n = Math.hypot(x, y, z)
          const lift = (1 - a) ** 2 * 0.0004 * thin + 0.00003
          const at = radius + lift
          positions[w] = centre[0] + (x / n) * at
          positions[w + 1] = centre[1] + (y / n) * at
          positions[w + 2] = centre[2] + (z / n) * at
          // the fillet turns from the lid's direction to the eyeball's
          const tilt = (1 - a) * 0.9
          normals[w] = x / n
          normals[w + 1] = y / n + tilt
          normals[w + 2] = z / n
          const nl = Math.hypot(normals[w], normals[w + 1], normals[w + 2])
          normals[w] /= nl
          normals[w + 1] /= nl
          normals[w + 2] /= nl
          w += 3
        }
      }
    }
    this.tear.geometry.attributes.position.needsUpdate = true
    this.tear.geometry.attributes.normal.needsUpdate = true
  }

  // --- updates ---

  /** The body changed: sizes and eye sockets. */
  setBody(rest: Float32Array): void {
    this.teeth.setBody(rest)
    this.tongue.setBody(rest)
    for (const { bound } of this.browMeshes) bound.setBody(rest)
    SIDES.forEach((side, s) => {
      const { centre, radius } = eyeOf(this.model, rest, side)
      this.centres[s].splice(0, 3, ...centre)
      this.eyes[s].radius = radius * 0.998
    })
    this.mouthFront.value = this.landmark(rest, 13, 2)
    this.closed = this.lipGap(rest)
    this.measured = false
  }

  /** Height between the middles of the red of both lips (landmarks 12 and 15). */
  private lipGap(positions: Float32Array): number {
    return this.landmark(positions, 12, 1) - this.landmark(positions, 15, 1)
  }

  /** One coordinate of a face landmark. */
  private landmark(positions: Float32Array, id: number, axis: number): number {
    const { faceIds, faceWeights } = this.model
    let sum = 0
    for (let k = 0; k < 3; k++) sum += faceWeights[id * 3 + k] * positions[faceIds[id * 3 + k] * 3 + axis]
    return sum
  }

  /** The expression changed. Reads the live positions of the surface it was built on. */
  update(gaze: { yaw: number; pitch: number }, blink: [number, number]): void {
    if (!this.measured) {
      this.measured = true
      this.lids.measure()
    }
    const t = Math.min(1, Math.max(0, (this.lipGap(this.live) - this.closed - 0.0008) / 0.0032))
    this.gape.value = 0.06 + 0.94 * t * t * (3 - 2 * t)
    this.teeth.place(this.live)
    this.tongue.place(this.live)
    this.browMeshes[this.brow].bound.place(this.live)
    for (const s of [0, 1]) this.placeEye(s, gaze, blink[s])
    this.lashes.place(this.lids, this.centres)
    this.placeTears()
    this.shade.place(this.lids, this.eyes)
  }

  private placeEye(side: number, gaze: { yaw: number; pitch: number }, blink: number): void {
    const { mesh, material, centre, radius } = this.eyes[side]
    const cy = Math.cos(gaze.yaw)
    const sy = Math.sin(gaze.yaw)
    const cp = Math.cos(gaze.pitch)
    const sp = Math.sin(gaze.pitch)
    // columns of yaw times pitch; a positive pitch looks up. Eyes sink in a little when the lids close.
    this.matrix.set(cy, -sy * sp, sy * cp, 0, 0, cp, sp, 0, -sy, -cy * sp, cy * cp, 0, 0, 0, 0, 1)
    mesh.matrix.copy(this.matrix)
    const e = mesh.matrix.elements
    for (let i = 0; i < 12; i++) e[i] *= radius
    e[12] = centre[0]
    e[13] = centre[1]
    e[14] = centre[2] - blink * 0.0009
    material.setTurn(gaze.yaw, gaze.pitch)
  }

  /** What a photo shows of eyes, lashes and mouth. */
  setScan(scan: Pick<Scan, 'eyes' | 'shade'> | null): void {
    this.mouthShade.value.setRGB(...(scan?.shade?.mouth ?? HALF))
    this.lashes.roots = scan?.eyes.lashes ?? 0.5
    this.eyes.forEach(({ material }, s) => {
      material.setMeasured(scan?.eyes ?? null)
      if (scan) material.setPhoto(scan.shade?.eyes[s] ?? OPEN, scan.shade?.glints[s] ?? null)
    })
  }

  setLook(spec: Pick<AvatarSpec, 'eyes' | 'makeup'>, browColor: Vec3): void {
    for (const eye of this.eyes) eye.material.setLook(spec.eyes)
    // half is natural, one is mascara
    const m = spec.makeup.lashes
    this.lashes.length = 0.62 + m * 0.76
    this.lashes.color.value.set('#1c120c').lerp(new Color('#040303'), m)
    if (spec.makeup.brows.color) this.browColor.value.set(spec.makeup.brows.color)
    else this.browColor.value.setRGB(...browColor)
    this.browAmount.value = 0.85 + spec.makeup.brows.amount * 0.6
  }

  /** Shows one of the brow shapes, or none. */
  setBrows(index: number | null): void {
    this.brow = index ?? this.brow
    this.browMeshes.forEach(({ mesh }, i) => (mesh.visible = i === index))
    if (index !== null) this.browMeshes[index].bound.place(this.live)
  }

  setEnvironment(texture: Texture | null, intensity: number): void {
    for (const { material } of this.eyes) {
      material.envMap = texture
      material.envMapIntensity = intensity
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose()
        ;(o.material as MeshPhysicalNodeMaterial).dispose()
      }
    })
  }
}
