import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, Matrix4, Mesh, MeshPhysicalNodeMaterial, type Node, type Texture } from 'three/webgpu'
import { attribute, clamp, float, mix, normalize, normalLocal, normalViewGeometry, smoothstep, texture, transformNormalToView, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'
import { buildOralNodeMaterial, buildTearlineNodeMaterial } from '@vendor/charbaby/web/charbaby-materials-webgpu.js'
import type { AvatarSpec } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { eyeOf, SIDES } from '@/body/eyes'
import { LOWER_ROW, teethOf } from '@/body/mouth'
import { luminance } from '@/core/image'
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
import { HOLLOW, INNER, inMouthMap, MouthOpening, slitOf } from './mouthLight'
import { Teeth } from './Teeth'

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
/** Colours of teeth and tongue in the photo, and light on the eyes apart from the shade of the lids, when nothing was measured. */
const TEETH: Vec3 = [0.95, 0.92, 0.88]
const DEEP: Vec3 = [0.8, 0.7, 0.68]
const OPEN: Vec3 = [0.52, 0.46, 0.42]
/** Of the shade that lids and lashes laid on the eyes in the photo, this power of it stays in any light, within these limits. */
const HOODED = { part: 0.5, least: 0.6, most: 1.08 }
/**
 * Everything in and around the eyes and the mouth. All of it hangs on the head bone: jaw, lids and lips move
 * by face units, which are already part of the vertex positions these parts are bound to.
 */
export class HeadParts {
  readonly group = new Group()
  /** Brows drawn as cards. Hidden when the skin texture has brows of its own. */
  readonly brows = new Group()
  private readonly teeth: Teeth
  private readonly tongue: BoundMesh
  private readonly browMeshes: { bound: BoundMesh; mesh: Mesh }[] = []
  private readonly eyes: { mesh: Mesh; material: EyeMaterial; centre: Vec3; radius: number }[] = []
  private readonly lids: LidCurves
  private readonly lashes = new Lashes()
  /** How far the lashes have the colour of the brows instead of the usual dark one. */
  private fair = 0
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

  constructor(
    private readonly model: BodyModel,
    private readonly surface: BodySurface,
    assets: HeadAssets,
    light: LightUniforms,
  ) {
    this.live = surface.live
    const { pack } = assets
    this.lids = new LidCurves(pack, surface.points)
    this.group.matrixAutoUpdate = false
    this.group.name = 'Head parts'

    // --- mouth ---
    this.teeth = new Teeth(pack, model)
    this.tongue = new BoundMesh(pack, 'tongue', true)
    this.opening = new MouthOpening(model)
    const { uvs } = surface.topology
    this.inside = new BufferAttribute(new Float32Array(uvs.length / 2).fill(1), 1).setUsage(DynamicDrawUsage)
    this.cheeks = Uint32Array.from(this.inside.array, (_, i) => i).filter((i) => inMouthMap(uvs[i * 2], uvs[i * 2 + 1]))
    const studio = float(1).sub(light.photo)
    for (const [bound, map, kind] of [
      [this.teeth, assets.teeth, 'teeth'],
      [this.tongue, assets.tongue, 'tongue'],
    ] as const) {
      const material = buildOralNodeMaterial({ name: kind, map, side: DoubleSide }, kind)
      const at = texture(map, uv())
      const crown = kind === 'teeth' ? attribute<'vec4'>('tint', 'vec4') : vec4(1, 1, 1, 0)
      const flesh = kind === 'teeth' ? mix(at.rgb.mul(vec3(1.05, 0.75, 0.75)), vec3(0.42, 0.15, 0.13), 0.6) : mix(at.rgb, vec3(0.5, 0.2, 0.18), 0.6)
      const base = mix(flesh, crown.rgb, crown.a)
      // light comes in between the lips, and some of it is thrown back by the walls of the mouth
      const got = attribute<'float'>('light', 'float').mul(kind === 'teeth' ? attribute<'float'>('open', 'float') : float(HOLLOW))
      // the lamps of a studio stand high, so what lies right behind a lip that is hardly raised is in its shade
      const lit = mix(got.pow(this.slit), got, light.photo)
      const all = vec3(lit).div(vec3(1).sub(vec3(...INNER).mul(float(1).sub(lit))))
      material.map = null
      const seen = kind === 'teeth' ? mix(this.deep, this.mouthShade, crown.a) : this.deep
      const own = kind === 'teeth' ? mix(vec3(1), this.enamel, crown.a) : vec3(1)
      material.colorNode = vec4(base.mul(all).mul(mix(own, seen, light.photo)), 1)
      material.aoNode = null
      // and it comes from the front, however the sky above looks
      material.normalNode = normalize(transformNormalToView(mix(normalLocal, vec3(0, 0, 1), float(1).sub(got).mul(0.7))))
      // the photo shows the gloss together with the colour
      material.roughnessNode = kind === 'teeth' ? mix(float(0.35), float(0.2), crown.a) : float(0.4)
      material.clearcoatNode = kind === 'teeth' ? lit.mul(0.45).mul(studio) : float(0)
      material.specularIntensityNode = lit.mul(0.8).mul(studio)
      // the share that gets between the lips is known already, their shadow would take it away once more
      this.add(bound.geometry, material, kind).receiveShadow = false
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
    this.tear = this.buildTear(studio)
    const shade = this.add(this.shade.geometry, this.shade.material, 'eye shade')
    shade.renderOrder = 0.5
    shade.receiveShadow = false
  }

  /** How teeth, and the flesh behind them, look in the photo against usual ones in the light that gets between the lips. */
  private readonly mouthShade = uniform(new Color(...TEETH))
  private readonly enamel = uniform(new Color(1, 1, 1))
  /** How dark a narrow opening of this mouth is in a studio, see `slitOf`. */
  private readonly slit = uniform(1)
  readonly deep = uniform(new Color(1, 1, 1))
  /** Share of the light that gets to each corner of the skin inside the mouth. */
  readonly inside: BufferAttribute
  private readonly cheeks: Uint32Array
  private readonly opening: MouthOpening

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
  private buildTear(studio: Node<'float'>) {
    const strip = this.strip(LID_STEPS + 1, TEAR_ROWS)
    const material = buildTearlineNodeMaterial({ name: 'Tears' }, { tearline_opacity: 0.5 })
    material.side = DoubleSide
    material.roughness = 0.12
    material.clearcoat = 0
    // the photo shows the wet edge of the lid with everything else
    material.opacityNode = (material.opacityNode as Node<'float'>).mul(float(1).sub(smoothstep(0, 1, uv().y))).mul(studio)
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
    // the tongue lies behind the lower teeth
    this.tongue.setBody(rest, teethOf(rest).lower.front - rest[LOWER_ROW.edge * 3 + 2] - LOWER_ROW.ahead)
    for (const { bound } of this.browMeshes) bound.setBody(rest)
    SIDES.forEach((side, s) => {
      const { centre, radius } = eyeOf(this.model, rest, side)
      this.centres[s].splice(0, 3, ...centre)
      this.eyes[s].radius = radius * 0.998
    })
    this.opening.setBody(rest)
    this.measured = false
  }

  /** The expression changed. Reads the live positions of the surface it was built on. */
  update(gaze: { yaw: number; pitch: number }, blink: [number, number]): void {
    if (!this.measured) {
      this.measured = true
      this.lids.measure()
    }
    this.opening.read(this.live)
    this.teeth.place(this.live)
    this.opening.light(this.teeth.positions, this.teeth.light)
    this.tongue.place(this.live)
    this.opening.light(this.tongue.positions, this.tongue.light, { behind: true })
    this.opening.light(this.surface.positions, this.inside.array as Float32Array, { list: this.cheeks })
    this.inside.clearUpdateRanges()
    this.inside.addUpdateRange(this.cheeks[0], this.cheeks[this.cheeks.length - 1] + 1 - this.cheeks[0])
    this.inside.needsUpdate = true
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
    this.mouthShade.value.setRGB(...(scan?.shade?.mouth ?? TEETH))
    this.slit.value = slitOf(scan?.shade?.mouth ?? TEETH)
    this.deep.value.setRGB(...(scan?.shade?.deep ?? DEEP))
    this.enamel.value.setRGB(...(scan?.shade?.enamel ?? [1, 1, 1]))
    this.lashes.fullness = scan?.eyes.lashes ?? 0.5
    // in a photo, light lashes are hardly there
    this.fair = Math.max(0, 1 - 2.4 * this.lashes.fullness)
    // the light of the photo can miss one eye; the other then tells what the lids let through
    const reached = scan?.shade ? Math.max(...scan.shade.eyes.map((e) => luminance(...e))) / luminance(...OPEN) : 1
    const hooded = Math.min(HOODED.most, Math.max(HOODED.least, reached ** HOODED.part))
    this.eyes.forEach(({ material }, s) => {
      material.setMeasured(scan?.eyes ?? null)
      material.setPhoto(scan?.shade?.eyes[s] ?? OPEN, scan?.shade?.glints[s] ?? null, scan?.shade?.looks?.[s] ?? null, hooded)
    })
  }

  setLook(spec: Pick<AvatarSpec, 'eyes' | 'makeup'>, browColor: Vec3): void {
    for (const eye of this.eyes) eye.material.setLook(spec.eyes)
    // half is natural, one is mascara
    const m = spec.makeup.lashes
    this.lashes.length = 0.62 + m * 0.76
    this.lashes.color.value.set('#100b08').lerp(new Color().setRGB(...browColor), 0.85 * this.fair).lerp(new Color('#040303'), Math.max(0, 2 * m - 1))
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
