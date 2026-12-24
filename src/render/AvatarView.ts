import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, Vector3, type Material, type Object3D, type SkinnedMesh, type Texture } from 'three/webgpu'
import { newAvatar, type AvatarSpec } from '@/avatar/spec'
import type { FittedGarment, GarmentPart, Performance, Scan, Strands } from '@/avatar/types'
import { SKIN_VERTS, type BodyModel, type BodyShape, type Expression } from '@/body/BodyModel'
import { sight } from '@/body/eyes'
import { BONE, makeRig, restPose, skinMatrices, solvePose, type Joints, type Rig } from '@/body/skeleton'
import type { FaceUnit } from '@/body/sliders'
import type { Vec3 } from '@/core/vec'
import { isClear, partMaterial } from '@/wardrobe/glass'
import { loadSkin } from './assets'
import { BaseLayer } from './BaseLayer'
import { BodySurface } from './BodySurface'
import type { Landmarks } from './camera'
import { CAPSULES } from './floor'
import { HeadParts } from './HeadParts'
import { PoseSkeleton, rigGeometry, rigged } from './pose'
import { Shade } from './Shade'
import { SkinMaterial, type SkinMaps } from './SkinMaterial'
import type { Stage } from './Stage'
import { rgbaTexture } from './textures'

/** Eye turn at which the lids have followed completely, in radians. */
const LID_REACH = 0.62
const BROWS: Vec3 = [0.042, 0.022, 0.013]

/** Limbs that shade the floor: joint, joint, radii. */
const LIMBS: [string, string, number, number][] = [
  ['foot_l', 'ball_l', 0.042, 0.036], ['foot_r', 'ball_r', 0.042, 0.036], ['ball_l', 'toe_l', 0.034, 0.02], ['ball_r', 'toe_r', 0.034, 0.02],
  ['calf_l', 'foot_l', 0.06, 0.042], ['calf_r', 'foot_r', 0.06, 0.042], ['thigh_l', 'calf_l', 0.085, 0.06], ['thigh_r', 'calf_r', 0.085, 0.06],
  ['pelvis', 'spine_02', 0.15, 0.13], ['spine_02', 'neck_01', 0.14, 0.1], ['head', 'head_top', 0.08, 0.08],
  ['upperarm_l', 'lowerarm_l', 0.05, 0.04], ['upperarm_r', 'lowerarm_r', 0.05, 0.04], ['lowerarm_l', 'hand_l', 0.04, 0.03], ['lowerarm_r', 'hand_r', 0.04, 0.03], ['hand_l', 'middle_03_l', 0.03, 0.015],
]

/** Bone that carries a joint or a tip. */
const carrier = (joint: string) => BONE[joint] ?? (joint.startsWith('toe') ? BONE[joint.replace('toe', 'ball')] : BONE.head)

/** One avatar on the stage: body, head parts, clothes and hair, moved by one skeleton. */
export class AvatarView {
  readonly root = new Group()
  /** Grows whenever something about the avatar looks different from before. */
  moves = 0
  /** Settles when the skin chosen last is on screen. Rejects when it could not be loaded. */
  ready: Promise<void> = Promise.resolve()
  private readonly surface: BodySurface
  private readonly skeleton = new PoseSkeleton()
  private readonly geometry = new BufferGeometry()
  private readonly shade: Shade
  private readonly material: SkinMaterial
  private readonly mesh: SkinnedMesh
  private readonly head: HeadParts
  private readonly base: BaseLayer
  private readonly garments = new Map<GarmentPart, SkinnedMesh>()
  private hair: Object3D | null = null
  private rigNow!: Rig
  private scan: Scan | null = null
  private scanMaps: SkinMaps | null = null
  private skinId = ''
  private skinMap: Texture | null = null
  private request = 0
  private look: Pick<AvatarSpec, 'skin' | 'eyes' | 'makeup'>
  private brows: number | null = 0
  /** Face units in effect, and those of the last update, to skip frames in which nothing moved. */
  private readonly face: Expression = {}
  private readonly shown: Record<string, number> = {}
  private readonly gaze = { yaw: 0, pitch: 0 }
  private readonly blink: [number, number] = [0, 0]
  private readonly capsules = new Float32Array(CAPSULES * 8)
  private readonly point = new Vector3()
  /** Skin matrices, height and turn of the last picture. */
  private readonly stood = new Float32Array(56 * 16 + 2)

  constructor(
    private readonly body: BodyModel,
    private readonly stage: Stage,
  ) {
    const { assets, light } = stage
    this.look = newAvatar()
    this.surface = new BodySurface(body)
    const { topology, positions, normals } = this.surface
    const { geometry } = this
    geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage))
    geometry.setAttribute('normal', new BufferAttribute(normals, 3).setUsage(DynamicDrawUsage))
    geometry.setAttribute('uv', new BufferAttribute(topology.uvs, 2))
    geometry.setAttribute('skinIndex', new BufferAttribute(topology.bones, 4))
    geometry.setAttribute('skinWeight', new BufferAttribute(topology.weights, 4))
    geometry.setIndex(new BufferAttribute(topology.indices, 1))
    this.shade = new Shade(body, this.surface, geometry, () => this.skeleton.matrices)
    this.head = new HeadParts(body, this.surface, assets.head, light)
    geometry.setAttribute('inside', this.head.inside)
    this.material = new SkinMaterial(assets.skin, light, this.shade.node, this.head.deep)
    this.mesh = rigged(geometry, this.material, this.skeleton, 'Skin')
    this.base = new BaseLayer(body, this.skeleton)
    this.root.name = 'Avatar'
    this.root.add(this.mesh, this.base.mesh, this.head.group)
    this.setShape(newAvatar().body)
    this.setGarments([])
    this.applyLook()
    this.setEnvironment(stage.environment, stage.eyeLight, stage.softLight)
    stage.addView(this)
  }

  get rig(): Rig {
    return this.rigNow
  }
  /** Base mesh at rest without expression, VERTS x 3. Overwritten by the next setShape. */
  get basePositions(): Float32Array {
    return this.surface.rest
  }
  /** The 56 skin matrices of the last frame. */
  get skin(): Float32Array {
    return this.skeleton.matrices
  }

  setShape(shape: BodyShape, residual?: Float32Array | null): void {
    const { surface } = this
    this.moves++
    surface.setShape(shape, residual, this.face)
    const { position, normal } = this.geometry.attributes as Record<string, BufferAttribute>
    for (const attribute of [position, normal]) {
      attribute.clearUpdateRanges()
      attribute.needsUpdate = true
    }
    const first = !this.rigNow
    this.rigNow = makeRig(this.body.joints(surface.rest))
    this.base.setBody(surface.rest, surface.points, surface.pointNormals)
    this.head.setBody(surface.rest)
    this.head.update(this.gaze, this.blink)
    this.shade.setBody()
    if (first) this.move(restPose(this.rigNow))
  }

  /** Maps, eye colours and tones measured in a photo. */
  setScan(scan: Scan | null): void {
    if (scan === this.scan) return
    this.scan = scan
    const old = this.scanMaps
    this.scanMaps = scan && {
      color: rgbaTexture(scan.body.color, true),
      normal: scan.body.normal && rgbaTexture(scan.body.normal, false),
      extra: scan.body.extra && rgbaTexture(scan.body.extra, false),
    }
    this.head.setScan(scan)
    this.skinId = ''
    this.applyLook()
    old?.color.dispose()
    old?.normal?.dispose()
    old?.extra?.dispose()
  }

  setLook(spec: Pick<AvatarSpec, 'skin' | 'eyes' | 'makeup'>): void {
    this.look = spec
    this.applyLook()
  }

  private applyLook(): void {
    const { look, scan } = this
    this.moves++
    const tone = scan?.tones.brows ?? BROWS
    this.material.setLook(look.skin, look.makeup, tone)
    this.head.setLook(look, tone)
    const source = look.skin.source === 'photo' && !this.scanMaps ? 'skin-1' : look.skin.source
    this.head.setBrows(source === 'photo' ? null : this.brows)
    if (source === this.skinId) return
    this.skinId = source
    const request = ++this.request
    if (source === 'photo') {
      this.material.setMaps(this.scanMaps, scan && { light: scan.light, tone: scan.tones.skin, hairline: !!scan.hair?.count })
      this.skinMap?.dispose()
      this.skinMap = null
      this.ready = Promise.resolve()
      return
    }
    this.ready = loadSkin(source).then(
      (color) => {
        // another skin was chosen meanwhile
        if (request !== this.request) return color.dispose()
        this.moves++
        this.material.setMaps({ color, normal: null, extra: null })
        this.skinMap?.dispose()
        this.skinMap = color
      },
      (error: unknown) => {
        if (request === this.request) this.skinId = ''
        throw error
      },
    )
    this.ready.catch(() => undefined)
  }

  /** Brow shape for skins from the catalogue: 0 to 5, or null when strands from the hair module are used. */
  setBrows(index: number | null): void {
    this.moves++
    this.brows = index
    if (this.skinId !== 'photo') this.head.setBrows(index)
  }

  /**
   * Shade on the scalp below hair, 0 to 1. Linear colour. `own` says that the hair is that of the photo in its own colour, so
   * that the hairline which the photo has left on the skin fits to it. Called whenever the hair has changed.
   */
  setScalp(color: Vec3, amount: number, own = false): void {
    this.moves++
    this.material.setScalp(new Color(...color), amount, own)
    this.shade.comb()
  }

  setGarments(garments: FittedGarment[]): void {
    this.moves++
    const wanted = new Set(garments.flatMap((g) => g.parts))
    for (const [part, mesh] of this.garments) {
      if (wanted.has(part)) continue
      this.root.remove(mesh)
      mesh.geometry.dispose()
      ;(mesh.material as Material).dispose()
      this.garments.delete(part)
    }
    const hides = new Uint8Array(SKIN_VERTS)
    const covers = { top: false, bottom: false }
    for (const garment of garments) {
      for (let v = 0; v < SKIN_VERTS; v++) hides[v] |= garment.hides[v]
      covers.top ||= garment.covers.top
      covers.bottom ||= garment.covers.bottom
      for (const part of garment.parts) {
        let mesh = this.garments.get(part)
        if (!mesh) {
          const geometry = rigGeometry(part.mesh)
          this.shade.attach(geometry)
          mesh = rigged(geometry, partMaterial(part, { photo: this.stage.light.photo, reach: this.shade.node }), this.skeleton, `${garment.id} ${part.id}`)
          mesh.castShadow = !isClear(part)
          this.garments.set(part, mesh)
          this.root.add(mesh)
        }
        // the shade of the lids and what shines on the eyes lie behind lenses
        mesh.renderOrder = part.fabric.weave === 'glass' ? 9 + garment.layer * 0.01 : garment.layer * 0.01
      }
    }
    const under = this.base.cover(covers, hides, garments.some(({ slot, covers }) => (slot === 'dress' || slot === 'bottom') && !covers.bottom))
    for (let v = 0; v < SKIN_VERTS; v++) hides[v] |= under[v]
    this.geometry.setIndex(new BufferAttribute(this.surface.visibleTriangles(hides), 1))
    this.shade.wear(Array.from(this.garments, ([part, { geometry }]) => ({ part, geometry })))
  }

  /** Mesh of a garment part, for cloth simulation that writes its positions. The stage wants a `touch` after that. */
  garmentMesh(part: GarmentPart): SkinnedMesh | undefined {
    return this.garments.get(part)
  }

  /** `strands` returns the hair as it is at rest, for the shade that it throws. */
  setHair(hair: Object3D | null, strands: () => Strands | null = () => null): void {
    this.moves++
    if (this.hair) this.root.remove(this.hair)
    this.hair = hair
    if (hair) this.root.add(hair)
    this.shade.comb(strands)
  }

  /** Called by the stage when the light set changes. `soft` is the light from all around, nine coefficients x RGB. */
  setEnvironment(texture: Texture | null, intensity: number, soft: Float32Array): void {
    this.moves++
    this.head.setEnvironment(texture, intensity)
    this.shade.setLight(soft)
  }

  /** Called by the stage once per picture. */
  update(dt: number): void {
    const { stood, root } = this
    const { matrices } = this.skeleton
    let moved = this.shade.update(dt, root.rotation.y, this.stage.quality === 'high')
    const watch = (i: number, value: number) => {
      if (Math.abs(stood[i] - value) < 1e-5) return
      stood[i] = value
      moved = true
    }
    for (let i = 0; i < matrices.length; i++) watch(i, matrices[i])
    watch(matrices.length, root.position.y)
    watch(matrices.length + 1, root.rotation.y)
    if (moved) this.moves++
  }

  /** Resolves when the soft shadows fit the pose, the clothes and the hair of this moment. */
  shaded(): Promise<void> {
    return this.shade.settled()
  }

  private move(pose: Performance['pose']): void {
    skinMatrices(this.rigNow, solvePose(this.rigNow, pose), this.skeleton.matrices)
    this.head.group.matrix.fromArray(this.skeleton.matrices, BONE.head * 16)
    this.head.group.matrixWorldNeedsUpdate = true
  }

  apply(performance: Performance): void {
    this.move(performance.pose)
    const { face, shown } = this
    const { yaw, pitch } = performance.gaze
    for (const unit in face) face[unit as FaceUnit] = 0
    for (const unit in performance.face) face[unit as FaceUnit] = performance.face[unit as FaceUnit]
    // the lids ride on the bulge of the cornea
    const add = (unit: FaceUnit, value: number) => {
      if (value <= 0) return
      face[unit] = Math.min(1, Math.max(0, (face[unit] ?? 0) + value))
    }
    add('eyeLookUpLeft', pitch / LID_REACH)
    add('eyeLookUpRight', pitch / LID_REACH)
    // the model's own "look up" leaves the upper lid too low
    add('eyeWideLeft', pitch * 1.3)
    add('eyeWideRight', pitch * 1.3)
    add('eyeLookDownLeft', -pitch / LID_REACH)
    add('eyeLookDownRight', -pitch / LID_REACH)
    add('eyeLookOutLeft', yaw / LID_REACH)
    add('eyeLookInRight', yaw / LID_REACH)
    add('eyeLookInLeft', -yaw / LID_REACH)
    add('eyeLookOutRight', -yaw / LID_REACH)
    let change = Math.abs(this.gaze.yaw - yaw) + Math.abs(this.gaze.pitch - pitch)
    for (const unit in face) change = Math.max(change, Math.abs((face[unit as FaceUnit] ?? 0) - (shown[unit] ?? 0)))
    if (change > 0.0015) {
      this.gaze.yaw = yaw
      this.gaze.pitch = pitch
      for (const unit in face) shown[unit] = face[unit as FaceUnit] ?? 0
      this.moves++
      this.surface.express(face, sight(yaw, pitch))
      const moved = this.surface.topology.movingCorners * 3
      const { position, normal } = this.geometry.attributes as Record<string, BufferAttribute>
      for (const attribute of [position, normal]) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, moved)
        attribute.needsUpdate = true
      }
      this.blink[0] = face.eyeBlinkLeft ?? 0
      this.blink[1] = face.eyeBlinkRight ?? 0
      this.head.update(this.gaze, this.blink)
    }
  }

  /** A joint of the rig as it is posed now, in world space. */
  joint(name: keyof Joints & string, out = new Vector3()): Vector3 {
    const m = this.skeleton.matrices
    const o = carrier(name) * 16
    const [x, y, z] = this.rigNow.joints[name]
    out.set(m[o] * x + m[o + 4] * y + m[o + 8] * z + m[o + 12], m[o + 1] * x + m[o + 5] * y + m[o + 9] * z + m[o + 13], m[o + 2] * x + m[o + 6] * y + m[o + 10] * z + m[o + 14])
    return this.root.matrixWorld ? out.applyMatrix4(this.root.matrixWorld) : out
  }

  /** Eight numbers per limb for the contact shadow. */
  limbs(): Float32Array {
    const { capsules, point } = this
    LIMBS.forEach(([a, b, ra, rb], i) => {
      this.joint(a, point).toArray(capsules, i * 8)
      capsules[i * 8 + 3] = ra
      this.joint(b, point).toArray(capsules, i * 8 + 4)
      capsules[i * 8 + 7] = rb
    })
    return capsules
  }

  landmarks(): Landmarks {
    this.root.updateMatrixWorld()
    const { joints } = this.rigNow
    let low = Infinity
    let high = -Infinity
    let left = Infinity
    let right = -Infinity
    for (const name in joints) {
      if (name === 'ground') continue
      const p = this.joint(name, this.point)
      low = Math.min(low, p.y)
      high = Math.max(high, p.y)
      left = Math.min(left, p.x)
      right = Math.max(right, p.x)
    }
    const centre = this.joint('pelvis')
    const crown = this.joint('head_top')
    const head = this.joint('head')
    const eyes = this.joint('eye_l').add(this.joint('eye_r')).multiplyScalar(0.5)
    const turn = (bone: number) => Math.atan2(this.skeleton.matrices[bone * 16 + 8], this.skeleton.matrices[bone * 16 + 10])
    // the chin lies about as far below the eyes as the crown lies above them
    const chin = eyes.clone().lerp(crown, -0.92).lerp(head, 0.12)
    return {
      floor: Math.max(0, low - 0.09),
      top: Math.max(high, crown.y) + 0.02,
      halfWidth: Math.max(right - centre.x, centre.x - left) + 0.08,
      centre,
      chin,
      crown,
      eyes,
      chest: this.joint('spine_03'),
      hands: [this.joint('middle_01_l'), this.joint('middle_01_r')],
      feet: [this.joint('ball_l'), this.joint('ball_r')],
      headTurn: turn(BONE.head),
      bodyTurn: turn(BONE.spine_03),
    }
  }

  get photoCamera(): Scan['camera'] | null {
    if (!this.scan) return null
    const { camera } = this.scan
    const [x, y, z] = camera.position
    // soles lift the avatar off the floor, and its photographer with it
    const { position } = this.root
    return { ...camera, position: [x + position.x, y + position.y, z + position.z] }
  }

  dispose(): void {
    this.request++
    this.stage.removeView(this)
    this.setHair(null)
    for (const mesh of this.garments.values()) {
      mesh.geometry.dispose()
      ;(mesh.material as Material).dispose()
    }
    this.garments.clear()
    this.shade.dispose()
    this.geometry.dispose()
    this.material.dispose()
    this.head.dispose()
    this.base.dispose()
    this.skinMap?.dispose()
    this.scanMaps?.color.dispose()
    this.scanMaps?.normal?.dispose()
    this.scanMaps?.extra?.dispose()
    this.root.removeFromParent()
  }
}
