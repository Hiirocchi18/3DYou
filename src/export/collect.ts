/**
 * Reads the avatar off the stage: meshes, painted textures, skeleton and movements. Drawing needs the graphics
 * card of the stage and stays on this thread, in short pieces; encoding and writing happen in a worker.
 */
import { type BufferGeometry, type MeshPhysicalNodeMaterial, type Node, type NodeMaterial, type SkinnedMesh } from 'three/webgpu'
import { float, vec3 } from 'three/tsl'
import type { GarmentPart, RigMesh } from '@/avatar/types'
import { SHADED } from '@/body/eyes'
import { FACE_UNITS, type FaceUnit } from '@/body/sliders'
import { toPose } from '@/body/skeleton'
import type { Vec3 } from '@/core/vec'
import { hairLevels } from '@/hair/skin'
import { garmentMaterial } from '@/wardrobe'
import { isCloth, metresPerUv, type ClothMesh } from '@/wardrobe/cloth-mesh'
import { Baker, type Baked, type BakeJob, type Frame, type Raw } from './bake'
import { FaceRig, type HeadPart } from './face'
import type { HairJob, HairLayer } from './hairCards'
import { Drape } from './drape'
import type { ExportSource, ModelOptions } from './index'
import { plainMaterial, type Model, type ModelAnimation, type ModelMaterial, type ModelMesh, type Morph } from './model'
import { bakeClip, jointsOf, restClip, worldOf } from './motion'
import type { PictureJob } from './pictures'

/** A model whose pictures and hair still have to be made. */
export interface Draft extends Omit<Model, 'images'> {
  pictures: PictureJob[]
  hair: HairJob[]
}

export interface CollectOptions extends Pick<ModelOptions, 'texture' | 'hair' | 'clips' | 'face'> {
  /** Skin and base layer also where clothes cover them, for solid prints. Nothing of it can be seen from outside. */
  whole?: boolean
  /** Leaves pictures out. */
  bare?: boolean
  /** Other programs will move the avatar: loose clothes are written as they were fitted, and what the stage does with them as shapes. */
  moves?: boolean
}

/** Tone of brows on skins without measured ones, as on the stage. */
const BROWS: Vec3 = [0.042, 0.022, 0.013]
/** A "look up" also widens the eye on the stage, and the face unit of the file contains that already. */
const WIDE_PER_LOOK = 0.62 * 1.3
/** Other programs let all light into the mouth, and teeth would shine between closed lips. */
const IN_MOUTH = 0.62
/** Pixels per metre of cloth at full texture size, as a share of that size. */
const DENSITY = 0.85

type Rig4 = Pick<RigMesh, 'bones' | 'weights'>

/** Only the listed triangles and the vertices they use. `from` tells where each vertex was. */
function compact(indices: ArrayLike<number>, keep: (a: number, b: number, c: number) => boolean, vertices: number) {
  const map = new Int32Array(vertices).fill(-1)
  const from: number[] = []
  const out: number[] = []
  for (let t = 0; t < indices.length; t += 3) {
    if (!keep(indices[t], indices[t + 1], indices[t + 2])) continue
    for (let k = 0; k < 3; k++) {
      const v = indices[t + k]
      if (map[v] < 0) map[v] = from.push(v) - 1
      out.push(map[v])
    }
  }
  return { map, from, indices: Uint32Array.from(out) }
}

const gather = (data: ArrayLike<number>, size: number, from: number[]) => Float32Array.from({ length: from.length * size }, (_, i) => data[from[Math.floor(i / size)] * size + (i % size)])

function remap(morph: Morph, map: Int32Array): Morph {
  const kept: number[] = []
  morph.index.forEach((v, i) => {
    if (map[v] >= 0) kept.push(i)
  })
  // the format wants rising numbers
  kept.sort((a, b) => map[morph.index[a]] - map[morph.index[b]])
  const pick = (data: Float32Array) => Float32Array.from({ length: kept.length * 3 }, (_, i) => data[kept[Math.floor(i / 3)] * 3 + (i % 3)])
  return { unit: morph.unit, index: Uint32Array.from(kept, (i) => map[morph.index[i]]), positions: pick(morph.positions), normals: morph.normals && pick(morph.normals) }
}

function uvFrame(uvs: ArrayLike<number>): Frame {
  let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < uvs.length; i += 2) {
    left = Math.min(left, uvs[i])
    right = Math.max(right, uvs[i])
    bottom = Math.min(bottom, uvs[i + 1])
    top = Math.max(top, uvs[i + 1])
  }
  return [left, bottom, Math.max(1e-6, right - left), Math.max(1e-6, top - bottom)]
}

const inFrame = (uvs: ArrayLike<number>, [left, bottom, w, h]: Frame) => Float32Array.from(uvs, (x, i) => (i % 2 ? (x - bottom) / h : (x - left) / w))

const alphaOf = ({ data }: Raw) => Uint8Array.from({ length: data.length / 4 }, (_, i) => (data[i * 4 + 3] > 127 ? 1 : 0))

export class Collector {
  private readonly pictures: PictureJob[] = []
  private readonly materials: ModelMaterial[] = []
  private readonly meshes: ModelMesh[] = []
  private readonly baker: Baker
  private expression: Partial<Record<FaceUnit, number>> = {}
  /** Where the vertices of each garment went. */
  private readonly sewn = new Map<GarmentPart, { mesh: number; map: Int32Array }>()

  constructor(
    private readonly source: ExportSource,
    private readonly options: CollectOptions,
    private readonly step: (share: number) => void,
    private readonly signal?: AbortSignal,
  ) {
    this.baker = new Baker(source.stage, signal)
  }

  async collect(): Promise<Draft> {
    const { source, options, signal, step } = this
    const { view, spec, scan, hair } = source
    await view.ready
    signal?.throwIfAborted()
    const model = view['body']
    const brows = view['skinId'] === 'photo' ? null : view['brows']
    const face = new FaceRig(source.stage, model, view.basePositions, spec, scan, brows, scan?.tones.brows ?? BROWS)
    const matrices = view.skin.slice()
    try {
      this.expression = { ...view['face'] }
      if (!options.face) face.hold({ face: this.expression, gaze: { ...view['gaze'] }, blink: [...view['blink']] })
      const parts = await face.collect(options.face ? FACE_UNITS : [], brows, (share) => step(share * 0.15), signal)
      this.addSkin(face, parts.skin, await this.paintSkin())
      step(0.3)
      this.addBase()
      await this.addHead(face, parts)
      step(0.35)
      await this.addGarments()
      const animations: ModelAnimation[] = []
      const { garments } = source
      const body = { model, positions: view.basePositions }
      const drape = options.moves && garments ? new Drape(garments, body, matrices, spec.motion.physics) : undefined
      /** The take of the cloth that belongs to each movement. */
      const takes = new Map<ModelAnimation, number>()
      if (options.clips.length) {
        const director = { rig: view.rig, ...body, spec, stance: source.stance, garments, drape }
        for (const [i, id] of options.clips.entries()) {
          const before = drape?.takes ?? 0
          const clip = await bakeClip(id, director, toPose(view.rig, worldOf(view.rig, matrices)), signal)
          if (clip) animations.push(clip)
          if (clip && drape && drape.takes > before) takes.set(clip, before)
          step(0.65 + (0.13 * (i + 1)) / options.clips.length)
        }
      }
      if (options.face || options.clips.length) animations.push(restClip(view.rig))
      if (drape) await this.drapeOn(drape, animations, takes)
      const world = worldOf(view.rig, matrices)
      const joints = view.rig.joints
      const center: Vec3 = [0, (joints.eye_l[1] + joints.head_top[1]) / 2 - 0.01, joints.head[2] + 0.005]
      const layers: HairLayer[] = options.hair && hair ? ['hair', 'beard', 'brows'] : []
      const jobs = layers.flatMap((layer): HairJob[] => {
        const strands = hair?.strands(layer)
        return strands ? [{ layer, strands, levels: hairLevels(model, view.basePositions), center }] : []
      })
      return { name: spec.name || 'Avatar', pictures: this.pictures, hair: jobs, materials: this.materials, meshes: this.meshes, joints: jointsOf(view.rig, world), animations, matrices, lift: view.root.position.y, credits: [] }
    } finally {
      face.dispose()
      this.baker.dispose()
    }
  }

  /** Gives loose clothes their shapes, and every movement of the whole body the weights for them. */
  private async drapeOn(drape: Drape, animations: ModelAnimation[], takes: ReadonlyMap<ModelAnimation, number>): Promise<void> {
    for (const { part, shapes, now, takes: weights } of await drape.folds()) {
      const sewn = this.sewn.get(part)
      if (!sewn) continue
      const mesh = this.meshes[sewn.mesh]
      mesh.morphs = shapes.map((shape) => remap(shape, sewn.map))
      mesh.expression = now
      // hands alone leave the cloth as it hangs on the stage, and the pose at rest shows it as it was cut
      for (const animation of animations) {
        const take = takes.get(animation)
        if (animation.hip) (animation.shapes ??= []).push({ mesh: sewn.mesh, weights: take === undefined ? new Float32Array(animation.times.length * shapes.length) : weights[take] })
      }
    }
  }

  private weightsNow(morphs: Morph[]): number[] {
    const now = this.expression
    return morphs.map(({ unit }) => {
      const value = now[unit as FaceUnit] ?? 0
      if (unit === 'eyeWideLeft') return Math.max(0, value - (now.eyeLookUpLeft ?? 0) * WIDE_PER_LOOK)
      if (unit === 'eyeWideRight') return Math.max(0, value - (now.eyeLookUpRight ?? 0) * WIDE_PER_LOOK)
      return value
    })
  }

  private add(mesh: Omit<ModelMesh, 'expression'>): void {
    if (mesh.indices.length) this.meshes.push({ ...mesh, expression: this.weightsNow(mesh.morphs) })
  }

  private picture(name: string, raw: Raw, covered: Uint8Array<ArrayBuffer> | null, alpha = false, quality?: number): number {
    return this.pictures.push({ name, ...raw, covered, alpha, quality }) - 1
  }

  /** Registers the maps of one surface. The relief map says which pixels were painted, because colour may be transparent. */
  private maps(name: string, baked: Baked, alpha: boolean): Pick<ModelMaterial, 'colorMap' | 'normalMap' | 'surfaceMap'> {
    const covered = alphaOf(baked.normal ?? baked.surface ?? baked.color)
    return {
      colorMap: this.picture(`${name} colour`, baked.color, covered.length * 4 === baked.color.data.length ? covered : null, alpha, 0.93),
      normalMap: baked.normal && this.picture(`${name} normal`, baked.normal, covered, false, 0.92),
      surfaceMap: baked.surface && this.picture(`${name} surface`, baked.surface, alphaOf(baked.surface), false, 0.88),
    }
  }

  // --- skin ---

  private async paintSkin(): Promise<ModelMaterial> {
    const look = plainMaterial('Skin', { roughness: 0.55 })
    if (this.options.bare) return look
    const { view } = this.source
    const material = view['material']
    const size = this.options.texture
    const baked = await this.baker.bake({
      geometry: view['geometry'],
      layers: { color: (material.colorNode as Node<'vec4'>).rgb, normal: material.normalNode as Node<'vec3'>, roughness: material.roughnessNode as Node<'float'>, occlusion: material['occlusion'].g },
      frame: [0, 0, 1, 1], width: size, height: size, surfaceShare: 0.5,
    })
    return { ...look, roughness: 1, ...this.maps('Skin', baked, false) }
  }

  /** The part that the face moves becomes a mesh of its own, so that programs need not carry 52 shapes for the whole body. */
  private addSkin(face: FaceRig, morphs: Morph[], look: ModelMaterial): void {
    const material = this.materials.push(look) - 1
    const { topology, positions, normals } = face.surface
    const indices = this.options.whole ? topology.indices : this.source.view['geometry'].index!.array
    const vertices = positions.length / 3
    const moving = topology.movingCorners
    const inFace = (a: number, b: number, c: number) => a < moving || b < moving || c < moving
    for (const [name, keep] of [['Head', inFace], ['Body', (a: number, b: number, c: number) => !inFace(a, b, c)]] as const) {
      const { map, from, indices: index } = compact(indices, keep, vertices)
      this.add({
        name, material, indices: index, uvs: gather(topology.uvs, 2, from), positions: gather(positions, 3, from), normals: gather(normals, 3, from), colors: null,
        ...skinOf(topology, from), morphs: name === 'Head' ? morphs.map((m) => remap(m, map)) : [],
      })
    }
  }

  private addBase(): void {
    const { mesh, color: { r, g, b } } = this.source.view['base']
    const layer = this.source.view['body'].baseLayer
    if (!mesh.visible && !this.options.whole) return
    const material = this.materials.push(plainMaterial('Base layer', { color: [r, g, b, 1], roughness: 0.92, twoSided: true })) - 1
    this.addRigged('Base layer', mesh.geometry, material, this.options.whole ? layer.tris : mesh.geometry.index!.array)
  }

  private addRigged(name: string, { attributes }: BufferGeometry, material: number, index: ArrayLike<number>, uvs: Float32Array | null = null, tones: Float32Array | null = null, part: GarmentPart | null = null): void {
    const { map, from, indices } = compact(index, () => true, attributes.position.count)
    if (part && indices.length) this.sewn.set(part, { mesh: this.meshes.length, map })
    this.add({
      // the stage writes the swinging cloth into its geometry, which would be the wrong shape for every other pose
      name, material, indices, positions: gather(part && this.options.moves ? part.mesh.positions : attributes.position.array, 3, from), normals: gather(attributes.normal.array, 3, from), uvs: uvs && gather(uvs, 2, from),
      colors: tones && Uint8Array.from({ length: from.length * 4 }, (_, i) => (i % 4 === 3 ? 255 : Math.round(tones[from[i >> 2]] * 255))),
      ...skinOf({ bones: attributes.skinIndex.array, weights: attributes.skinWeight.array as Float32Array }, from), morphs: [],
    })
  }

  // --- face parts ---

  private async addHead(face: FaceRig, parts: Awaited<ReturnType<FaceRig['collect']>>): Promise<void> {
    const { bare, texture } = this.options
    const { spec } = this.source
    const put = (part: HeadPart, name: string, look: ModelMaterial) => {
      const { source, ...mesh } = part
      void source
      this.add({ ...mesh, name, material: this.materials.push(look) - 1 })
    }
    const paint = async (name: string, look: Partial<ModelMaterial>, job: Pick<BakeJob, 'geometry' | 'layers' | 'solid'>, width: number, height = width, alpha = false): Promise<ModelMaterial> => {
      const base = plainMaterial(name, look)
      return bare ? base : { ...base, ...this.maps(name, await this.baker.bake({ ...job, frame: [0, 0, 1, 1], width, height }), alpha) }
    }
    const colour = (part: HeadPart) => ((part.source.material as NodeMaterial).colorNode as Node<'vec4'>).rgb
    const small = Math.min(1024, texture / 2)

    put(parts.eyes, 'Eyes', await paint('Eyes', { roughness: 0.32, coat: [Math.min(1, spec.eyes.catchlight * 1.1), 0.04] }, { geometry: face.ball, layers: { color: colour(parts.eyes) }, solid: true }, small))
    await face.open(async () => {
      for (const [part, name] of [[parts.teeth, 'Teeth'], [parts.tongue, 'Tongue']] as const)
        put(part, name, await paint(name, { roughness: name === 'Teeth' ? 0.24 : 0.4, twoSided: true }, { geometry: part.source.geometry, layers: { color: colour(part).mul(IN_MOUTH) }, solid: true }, small / 2))
    })
    put(parts.lashes, 'Lashes', plainMaterial('Lashes', { color: [...face.lashTone, 1], roughness: 0.6 }))
    const cover = (part: HeadPart) => (part.source.material as NodeMaterial).opacityNode as Node<'float'>
    if (parts.brows) put(parts.brows, 'Brows', await paint('Brows', { alpha: 'blend', roughness: 0.6, twoSided: true }, { geometry: parts.brows.source.geometry, layers: { color: colour(parts.brows), opacity: cover(parts.brows) } }, small / 2, small / 4, true))
    if (!bare) {
      const shade = await paint('Eye shade', { alpha: 'blend', twoSided: true }, { geometry: parts.shade.source.geometry, layers: { color: vec3(...SHADED), opacity: cover(parts.shade) } }, 128, 32, true)
      put(parts.shade, 'Eye shade', shade)
    }
  }

  // --- clothes ---

  private async addGarments(): Promise<void> {
    const garments = [...this.source.view['garments']]
    for (const [i, [part, mesh]] of garments.entries()) {
      await this.addGarment(part, mesh)
      this.step(0.35 + (0.3 * (i + 1)) / garments.length)
    }
  }

  private async addGarment(part: GarmentPart, mesh: SkinnedMesh): Promise<void> {
    const { fabric, maps } = part
    const name = garmentName(mesh.name, new Set(this.meshes.map((m) => m.name)))
    const worn = mesh.material as MeshPhysicalNodeMaterial
    const uvs = part.mesh.uvs
    const frame = uvFrame(uvs)
    const see = fabric.opacity < 1 || fabric.weave === 'glass'
    const look = plainMaterial(name, {
      color: [worn.color.r, worn.color.g, worn.color.b, see ? fabric.opacity : 1], roughness: fabric.roughness, metalness: fabric.metalness, twoSided: part.twoSided, alpha: see ? 'blend' : 'opaque',
      coat: worn.clearcoat > 0 ? [worn.clearcoat, worn.clearcoatRoughness] : null,
      sheen: fabric.sheen > 0 ? [...(worn.color.toArray() as [number, number, number]).map((x) => (x * 0.75 + 0.12) * fabric.sheen * 0.55) as [number, number, number], worn.sheenRoughness] : null,
    })
    // folds darken single vertices, which a texture shared by front and back could not show
    const cloth = isCloth(part.mesh) ? part.mesh : null
    const tones = cloth && Float32Array.from(cloth.shade, (deep) => 1 - 0.55 * Math.min(1, Math.max(0, deep)))
    if (this.options.bare) return this.addRigged(name, mesh.geometry, this.materials.push(look) - 1, mesh.geometry.index!.array)

    const plain = garmentMaterial({ ...part, color: `#${worn.color.getHexString()}`, mesh: cloth ? unfolded(cloth) : part.mesh })
    try {
      const metres = metresPerUv(part.mesh)
      // shoes and other small things are looked at from nearer
      const density = this.options.texture * DENSITY * (Math.max(frame[2], frame[3]) * metres < 0.7 ? 2 : 1)
      const pixels = (wide: number) => Math.min(this.options.texture, Math.max(64, Math.ceil((wide * metres * density) / 32) * 32))
      const baked = await this.baker.bake({
        geometry: mesh.geometry, frame, width: pixels(frame[2]), height: pixels(frame[3]), surfaceShare: 0.5,
        layers: { color: plain.colorNode as Node<'vec3'>, opacity: (plain.opacityNode as Node<'float'> | null) ?? float(1), normal: plain.normalNode as Node<'vec3'>, roughness: plain.roughnessNode as Node<'float'>, occlusion: plain.aoNode as Node<'float'> },
      })
      const holes = !!maps && hasHoles(baked)
      Object.assign(look, { color: [1, 1, 1, see ? fabric.opacity : 1], roughness: 1, ...(holes ? { alpha: 'mask' } : {}) }, this.maps(name, baked, holes))
      this.addRigged(name, mesh.geometry, this.materials.push(look) - 1, mesh.geometry.index!.array, inFrame(uvs, frame), tones, part)
    } finally {
      plain.dispose()
    }
  }
}

/** What a garment is called in other programs: the words of its id, and a number when the word is taken. */
export function garmentName(id: string, taken: ReadonlySet<string>): string {
  const words = id.replace(/^\w+:/, '').replace(/ main$/, '').replace(/[-_\s]+/g, ' ').trim()
  const name = words.replace(/^\w/, (c) => c.toUpperCase()) || 'Clothes'
  for (let n = 1; ; n++) if (!taken.has(n > 1 ? `${name} ${n}` : name)) return n > 1 ? `${name} ${n}` : name
}

/** The same cloth without the shade of its folds. */
const unfolded = (cloth: ClothMesh): ClothMesh => ({ ...cloth, shade: new Float32Array(cloth.shade.length) })

/** Whether cloth is cut out inside its painted area. */
function hasHoles({ color, normal }: Baked): boolean {
  if (!normal) return false
  let open = 0
  let all = 0
  for (let i = 3; i < color.data.length; i += 4) {
    if (normal.data[i] < 128) continue
    all++
    if (color.data[i] < 120) open++
  }
  return open > all * 0.0005
}

const skinOf = ({ bones, weights }: { bones: ArrayLike<number>; weights: ArrayLike<number> }, from: number[]): Rig4 => ({ bones: Uint16Array.from({ length: from.length * 4 }, (_, i) => bones[from[i >> 2] * 4 + (i & 3)]), weights: gather(weights, 4, from) })
