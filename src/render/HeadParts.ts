import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, Matrix4, Mesh, MeshPhysicalNodeMaterial, NormalBlending, type Node, type Texture } from 'three/webgpu'
import { clamp, float, mix, normalViewGeometry, positionLocal, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl'
import { buildEyeOcclusionNodeMaterial, buildOralNodeMaterial, buildTearlineNodeMaterial } from '@vendor/charbaby/web/charbaby-materials-webgpu.js'
import type { AvatarSpec } from '@/avatar/spec'
import type { BodyModel } from '@/body/BodyModel'
import type { Pack } from '@/core/pack'
import type { Vec3 } from '@/core/vec'
import type { BodySurface } from './BodySurface'
import { BoundMesh } from './BoundMesh'
import { eyeGeometry, EyeMaterial, IRIS } from './eyes'
import type { HeadPackData } from './headPack'
import { Lashes } from './Lashes'
import { LidCurves } from './lids'
import type { LightUniforms } from './lightUniforms'

export interface HeadAssets {
  pack: Pack<HeadPackData>
  teeth: Texture
  tongue: Texture
  brows: Texture
  eye: Texture
}

/** Vertices of the eyeballs in the base mesh. */
const EYE_VERTICES = [14598, 14670] as const
const EYE_VERTEX_COUNT = 72

/** Points along each eyelid, upper and lower, where strips and lashes are attached. */
const LID_STEPS = 24
const TEAR_ROWS = 5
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
  private readonly shade: { geometry: BufferGeometry; positions: Float32Array }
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
      const enamel = mix(vec3(0.66, 0.56, 0.42), vec3(0.9, 0.85, 0.75), smoothstep(0.15, 0.6, at.g))
      const flesh = mix(at.rgb.mul(vec3(1.05, 0.75, 0.75)), vec3(0.42, 0.13, 0.12), 0.45)
      const base = kind === 'teeth' ? mix(enamel, flesh, gum) : mix(at.rgb, vec3(0.62, 0.24, 0.22), 0.55)
      // little light gets past the lips
      const inside = mix(float(0.22), float(1), smoothstep(-0.046, -0.012, depth.sub(this.mouthFront))).mul(this.gape)
      material.map = null
      material.colorNode = vec4(base.mul(mix(vec3(inside.mul(inside), inside.mul(inside).mul(0.6), inside.mul(inside).mul(0.6)), vec3(inside), inside)), 1)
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
    this.shade = this.buildShade()
  }

  private readonly mouthFront = uniform(0.1)
  /** Light that gets in between the lips: next to none until they part by a few millimetres. */
  private readonly gape = uniform(1)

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

  // --- strips along the lids ---

  private strip(columns: number, rows: number, along: (c: number) => number, across: (r: number) => number) {
    const count = columns * rows * 2
    const positions = new Float32Array(count * 3)
    const normals = new Float32Array(count * 3)
    const uvs = new Float32Array(count * 2)
    const index: number[] = []
    for (let s = 0; s < 2; s++)
      for (let c = 0; c < columns; c++)
        for (let r = 0; r < rows; r++) {
          const i = (s * columns + c) * rows + r
          uvs[i * 2] = along(c / (columns - 1))
          uvs[i * 2 + 1] = across(r / (rows - 1))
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
    const strip = this.strip(LID_STEPS + 1, TEAR_ROWS, (c) => c, (r) => r)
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

  /** Soft shade that both lids and the lashes cast on the eyeball. */
  private buildShade() {
    const strip = this.strip(LID_STEPS * 2 + 1, 4, (c) => c, (r) => 1 - r)
    const material = buildEyeOcclusionNodeMaterial({ name: 'Eye shade' }, {})
    const at = uv()
    // charbaby shades only below the upper lid; here the strip goes all around, strongest at the top
    const upper = smoothstep(0, 0.08, at.x).mul(float(1).sub(smoothstep(0.42, 0.56, at.x)))
    const strength = at.y.mul(at.y).mul(mix(float(0.42), float(0.78), upper))
    material.blending = NormalBlending
    material.premultipliedAlpha = false
    material.colorNode = vec4(0.05, 0.022, 0.018, 1)
    material.opacityNode = strength
    material.side = DoubleSide
    const mesh = this.add(strip.geometry, material, 'eye shade')
    mesh.renderOrder = 0.5
    mesh.receiveShadow = false
    return strip
  }

  private placeStrips(): void {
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

    const out = this.shade.positions
    w = 0
    for (let s = 0; s < 2; s++) {
      const { centre, radius } = this.eyes[s]
      const middle: Vec3 = [0, 0, 0]
      for (let k = 0; k < 8; k++) {
        this.lids.onLid(s, 2, k / 8, lid)
        for (let c = 0; c < 3; c++) middle[c] += lid[c] / 8
      }
      for (let c = 0; c <= LID_STEPS * 2; c++) {
        const upper = c <= LID_STEPS
        const t = upper ? this.lids.along(s, 0, c / LID_STEPS) : this.lids.along(s, 1, 2 - c / LID_STEPS)
        this.lids.onLid(s, 1.6, t, lid)
        const reach = Math.hypot(middle[0] - lid[0], middle[1] - lid[1], middle[2] - lid[2])
        for (let r = 0; r < 4; r++) {
          // towards the middle of the opening, never past it
          const go = Math.min(0.85, ((r / 3) * (upper ? 0.0058 : 0.0032)) / Math.max(reach, 1e-5))
          const x = lid[0] + (middle[0] - lid[0]) * go - centre[0]
          const y = lid[1] + (middle[1] - lid[1]) * go - centre[1]
          const z = lid[2] + (middle[2] - lid[2]) * go - centre[2]
          const l = Math.hypot(x, y, z)
          const at = radius * 1.012 + 0.00025 + this.bulge(s, x / l, y / l, z / l) * radius
          out[w++] = centre[0] + (x / l) * at
          out[w++] = centre[1] + (y / l) * at
          out[w++] = centre[2] + (z / l) * at
        }
      }
    }
    this.shade.geometry.attributes.position.needsUpdate = true
  }

  /** Height of the cornea above the ball in a given direction, so that strips do not cut through it. */
  private bulge(side: number, x: number, y: number, z: number): number {
    const e = this.eyes[side].mesh.matrix.elements
    const r = this.eyes[side].radius
    const cos = (x * e[8] + y * e[9] + z * e[10]) / r
    const off = Math.sqrt(Math.max(0, 1 - cos * cos))
    return off > IRIS + 0.06 ? 0 : 0.062 * (1 - (off / (IRIS + 0.06)) ** 2)
  }

  // --- updates ---

  /** The body changed: sizes and eye sockets. */
  setBody(rest: Float32Array): void {
    this.teeth.setBody(rest)
    this.tongue.setBody(rest)
    for (const { bound } of this.browMeshes) bound.setBody(rest)
    const joints = this.model.jointVertices
    for (const s of [0, 1]) {
      const eye = this.eyes[s]
      const list = joints[s === 0 ? 'eye_l' : 'eye_r']
      eye.centre.fill(0)
      for (const v of list) for (let c = 0; c < 3; c++) eye.centre[c] += rest[v * 3 + c] / list.length
      let r = 0
      for (let i = 0; i < EYE_VERTEX_COUNT; i++) {
        const v = (EYE_VERTICES[s] + i) * 3
        r += Math.hypot(rest[v] - eye.centre[0], rest[v + 1] - eye.centre[1], rest[v + 2] - eye.centre[2])
      }
      eye.radius = (r / EYE_VERTEX_COUNT) * 0.998
    }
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
    this.placeStrips()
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

  setMeasured(eyes: { iris: Vec3; rim: Vec3; white: Vec3 } | null): void {
    for (const eye of this.eyes) eye.material.setMeasured(eyes)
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
