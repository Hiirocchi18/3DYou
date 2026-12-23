/**
 * From the reading of a photo to a finished scan, in four steps: body and face, clothes, hair, colours. Runs in a
 * worker of its own and, for tests, in Node.
 */
import type { PhotoHairInput, Scan, ScanGarment, Strands } from '@/avatar/types'
import { bakeClothes, type SuitLayout } from '@/bake/clothes'
import { lightOn, turnLight, type MeasuredLight } from '@/bake/light'
import { readLook } from '@/bake/look'
import { Shot } from '@/bake/shot'
import { bakeSkin } from '@/bake/skin'
import { unroll } from '@/bake/unroll'
import { averageShape, SKIN_VERTS, type BodyModel, type Expression } from '@/body/BodyModel'
import { BONE, BONES, skinMatrices, toPose, TWISTS } from '@/body/skeleton'
import { RenderSurface } from '@/body/surface'
import { distanceTo, linearToLab, srgbToLinear, type Plane, type Rgba } from '@/core/image'
import { skinPositions, triangulate } from '@/core/mesh'
import { projectPoints, rasterTriangles, type PhotoCamera } from '@/core/raster'
import type { Vec3 } from '@/core/vec'
import { fitBody, uprightOf } from '@/fit/body'
import { fitCloth, type ClothFit } from '@/fit/cloth'
import { fitFace, fitGaze } from '@/fit/face'
import { findGarments } from '@/fit/garments'
import { distinctHands, fitHands } from '@/fit/hands'
import type { HumanState } from '@/fit/human'
import { Patch, unpose } from '@/fit/patch'
import { eyeOf } from '@/fit/seat'
import { fitSkin } from '@/fit/skin'
import { materialMap, measureSurface, viewCamera, type MeasuredSurface } from '@/fit/surface'
import { strandsFromPhoto } from '@/hair/fromPhoto'
import { strandLength } from '@/hair/strands'
import { pixelsPerMetre } from '@/photo/scale'
import type { Reading } from '@/photo/types'
import { measureBody } from '@/body/measure'
import type { ScanAnswers } from '.'
import { faceColours } from './colours'
import { movedWorld, placeInWorld, turnOf } from './frame'
import { measuredTapes, type Tape } from './marks'
import { remarksOn } from './remarks'

const STRANDS = 48000
const SKIN_MAP = 2048
/** Hair shorter than this is drawn on the scalp as well. */
const CROPPED = 0.013
const HAND = /^(hand|thumb|index|middle|ring|pinky)/

export interface BuildAssets {
  model: BodyModel
  suit: { pieces: Uint8Array; layout: SuitLayout }
  /** The catalogue of skins with their mean colours as sRGB hex. */
  skins: { file: string; color: string }[]
  loadSkin: (file: string) => Promise<Rgba>
}

interface Fit {
  camera: PhotoCamera
  mask: Plane
  expression: Expression
  state: HumanState
}

interface Body extends Fit {
  /** Base vertices at rest and in the pose of the photo: as the controls make them, and as the photo shows them. */
  rest: Float32Array
  posed: Float32Array
  own: { rest: Float32Array; posed: Float32Array }
  /** The skin alone, as the photo shows it, in camera space. */
  points: Float32Array
  head: MeasuredSurface
  body: MeasuredSurface
  residual: Float32Array
}

export class ScanBuilder {
  private body!: Body
  private light!: MeasuredLight
  private cloth!: ClothFit
  private garments: ScanGarment[] = []
  private strands: { hair: Strands | null; beard: Strands | null } = { hair: null, beard: null }
  private readonly triangles: Uint32Array

  constructor(
    private readonly assets: BuildAssets,
    private readonly reading: Reading,
    private readonly answers: ScanAnswers,
    /** Share of the current step that is done. May throw to stop. */
    private readonly report: (share: number) => void = () => {},
  ) {
    this.triangles = triangulate(assets.model.quads)
  }

  /** Camera, pose, build, face and the surface of the skin. Returns the tapes with their lengths. */
  shape(tapes: Tape[]): Tape[] {
    const { model } = this.assets
    const fit = this.fit()
    this.report(0.7)
    this.body = this.surface(fit)
    this.light = lightOn(this.reading.body, fit.mask)
    this.report(1)
    const { height, shoulders } = measureBody(model, this.body.rest)
    return measuredTapes(tapes, fit.state.rig, fit.state.world, fit.camera, { height, shoulders })
  }

  /** The body of the controls in the pose of the photo. */
  private fit(): Fit {
    const { assets, answers, report } = this
    const { model } = assets
    const reading = { ...this.reading, hands: distinctHands(this.reading.hands, this.reading.pose, pixelsPerMetre(this.reading.pose)) }
    const start = averageShape()
    start.macros.age = 0.55
    if (answers.frame !== null) start.macros.frame = answers.frame
    const { camera, mask, state } = fitBody(model, reading, { start, frameSpread: answers.frame === null ? 0.3 : 0.12, height: answers.height, onRound: (round, rounds) => report((0.6 * round) / rounds) })
    let { shape, world } = state
    const { rig } = state
    let expression: Expression = {}
    if (reading.face) ({ shape, expression, world } = fitFace({ model, face: reading.face, camera, shape, rig, world }))
    fitHands(rig, world, camera, reading.hands)
    return { camera, mask, expression, state: { ...state, shape, world, matrices: skinMatrices(rig, world) } }
  }

  /** What the photo shows beyond the controls. */
  private surface(fit: Fit): Body {
    const { assets, reading, triangles } = this
    const { model } = assets
    const { camera, mask, expression, state } = fit
    const { shape, matrices } = state
    const rest = model.shape(shape).slice()
    const pose = (from: Float32Array) => skinPositions(model.express(from.slice(), expression), model.skinBones, model.skinWeights, matrices)
    const posed = pose(rest)
    const head = measureSurface(reading.head, reading.head.matte, camera, posed, triangles, 0.1)
    const body = measureSurface(reading.body, mask, camera, posed, triangles, 0.16)
    const { residual } = fitSkin({ model, rest, posed, expression, matrices, triangles, camera, head, body, bodyMask: mask, face: reading.face })
    const ownRest = rest.map((v, i) => v + residual[i])
    const own = { rest: ownRest, posed: pose(ownRest) }
    return { ...fit, rest, posed, own, points: own.posed.slice(0, SKIN_VERTS * 3), head, body, residual }
  }

  /** Cuts the clothes of the photo into garments that can be worn, with their textures. */
  clothes(): void {
    const { assets, body: b, light, reading, report, triangles } = this
    const { model, suit } = assets
    const view = reading.body
    this.cloth = fitCloth({ model, rest: b.rest, posed: b.posed, matrices: b.state.matrices, skinTriangles: triangles, view, mask: b.mask, camera: b.camera })
    report(0.3)

    const patch = new Patch(model, model.tights, 2)
    const { points } = this.cloth
    const smooth = unpose(this.cloth.body, patch.bones, patch.weights, b.state.matrices)
    const outer = unpose(points, patch.bones, patch.weights, b.state.matrices)
    const unrolled = unroll(patch, suit.pieces, smooth, outer)
    const everything = joined(b.points, points)
    const both = joinedTriangles(triangles, patch.triangles, b.points.length / 3)
    const height = Float32Array.from({ length: patch.triangles.length / 3 }, (_, t) => (smooth[patch.triangles[t * 3] * 3 + 1] + smooth[patch.triangles[t * 3 + 1] * 3 + 1] + smooth[patch.triangles[t * 3 + 2] * 3 + 1]) / 3)
    const { garments } = findGarments({ view, mask: b.mask, materials: materialMap(view.classes), camera: viewCamera(b.camera, view.crop, view.size), points: everything, triangles: both, first: triangles.length / 3, partOf: unrolled.partOf, height, crotch: unrolled.crotch })
    if (!garments.length) return report(1)
    report(0.45)

    const shot = new Shot(reading.detail, b.camera, reading, everything, both)
    const looks = readLook({ patch, unrolled, points, normals: patch.normals(points), shot, light: light.light, garments, crop: view.crop, hands: this.aroundHands(shot) })
    report(0.6)
    this.garments = bakeClothes({ patch, layout: suit.layout, unrolled, looks, shot, garments, crop: view.crop, rest: b.own.rest, body: smooth, outer })
    report(1)
  }

  /** Grows hair and beard as the photo shows them. */
  hair(): void {
    const { assets, body: b, light } = this
    const input: PhotoHairInput = { model: assets.model, head: b.head, body: b.body, posed: b.own.posed, rest: b.own.rest, matrices: b.state.matrices, light: light.light }
    this.strands = strandsFromPhoto(input, { strands: STRANDS })
    this.report(1)
  }

  /** Skin, eyes and everything that is left. */
  async paint(photo: Rgba, id: string): Promise<Scan> {
    const { assets, body: b, light, reading, report, strands } = this
    const { model } = assets
    const { face, detail } = reading
    const [tone] = light.albedo
    const shot = this.skinShot()
    report(0.2)
    const base = await assets.loadSkin(nearest(assets.skins, tone).file)
    report(0.3)
    const surface = new RenderSurface(model.quads, SKIN_VERTS, { bones: model.skinBones, weights: model.skinWeights }, { quads: model.uvQuads, uvs: model.uvs })
    const body = bakeSkin({ model, surface, points: b.points, shot, detail, light: light.light, face, tone, base, size: SKIN_MAP, shortHair: lengthOf(strands.hair) < CROPPED })
    report(0.9)

    const { rig, world } = b.state
    const seen = (id: number) => reading.pose[id].visibility
    const placement = placeInWorld(rig, world, uprightOf(b.state), Math.min(1, Math.max(seen(27), seen(28)) * 1.3), b.points)
    const colours = face && faceColours(face, detail, shot, light.light)
    const hair = strands.hair ? meanColour(strands.hair) : null
    const [left, right] = (['l', 'r'] as const).map((side) => eyeOf(model, b.own.posed, side))
    const scale = photo.width / reading.width
    return {
      id,
      photo,
      shape: b.state.shape,
      residual: b.residual,
      pose: toPose(rig, movedWorld(world, placement)),
      expression: b.expression,
      gaze: face ? fitGaze(face, b.camera, { l: left.centre, r: right.centre }, left.radius, turnOf(rig, world, 'head')) : { yaw: 0, pitch: 0 },
      camera: { width: photo.width, height: photo.height, focal: b.camera.focal * scale, cx: b.camera.cx * scale, cy: b.camera.cy * scale, position: placement.shift, rotation: placement.turn },
      light: turnLight(light.light, placement.turn),
      body,
      eyes: colours?.eyes ?? DEFAULT_EYES,
      tones: { skin: tone, lips: colours?.lips ?? [tone[0] * 0.8, tone[1] * 0.55, tone[2] * 0.58], hair: hair ?? colours?.brows ?? DARK, brows: colours?.brows ?? hair ?? DARK },
      garments: this.garments,
      hair: strands.hair,
      beard: strands.beard,
      notes: remarksOn(reading, turnOf(rig, world, 'spine_03')),
    }
  }

  /** Pixels of the detail image within 3 cm of a hand. */
  private aroundHands(shot: Shot): Uint8Array {
    const { assets, body: b, triangles } = this
    const { skinBones, skinWeights } = assets.model
    const names = [...BONES, ...TWISTS.map(([name]) => name)]
    const isHand = (v: number) => [0, 1, 2, 3].reduce((sum, k) => sum + (HAND.test(names[skinBones[v * 4 + k]]) ? skinWeights[v * 4 + k] : 0), 0) > 0.5
    const list: number[] = []
    for (let t = 0; t < triangles.length; t += 3) if (isHand(triangles[t])) list.push(triangles[t], triangles[t + 1], triangles[t + 2])
    // a quarter of the resolution is plenty for a margin of this size
    const { width, height } = shot.image
    const [w, h] = [Math.ceil(width / 4), Math.ceil(height / 4)]
    const small: PhotoCamera = { width: w, height: h, focal: shot.camera.focal / 4, cx: shot.camera.cx / 4, cy: shot.camera.cy / 4 }
    const mask = new Float32Array(w * h)
    rasterTriangles(projectPoints(small, b.points), 3, list, w, h, (i) => (mask[i] = 1))
    const far = distanceTo({ width: w, height: h, data: mask })
    const reach = (0.03 * small.focal) / -b.state.world.p[BONE.pelvis][2]
    const out = new Uint8Array(width * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (far.data[(y >> 2) * w + (x >> 2)] < reach) out[y * width + x] = 1
    return out
  }

  /** The photo with only that cloth in front of the skin which it really shows. */
  private skinShot(): Shot {
    const { body: b, cloth, reading, triangles } = this
    const { points, patch } = cloth
    const { classes, crop, size } = reading.body
    const at = projectPoints(viewCamera(b.camera, crop, size), points)
    const isCloth = (v: number) => {
      const x = Math.floor(at[v * 3])
      const y = Math.floor(at[v * 3 + 1])
      if (x < 0 || y < 0 || x >= size || y >= size) return false
      return classes.clothes.data[y * size + x] + classes.other.data[y * size + x] > 0.5
    }
    const worn: number[] = []
    const t = patch.triangles
    for (let i = 0; i < t.length; i += 3) if (isCloth(t[i]) && isCloth(t[i + 1]) && isCloth(t[i + 2])) worn.push(t[i], t[i + 1], t[i + 2])
    return new Shot(reading.detail, b.camera, reading, joined(b.points, points), joinedTriangles(triangles, worn, b.points.length / 3))
  }
}

const DARK: Vec3 = [0.03, 0.02, 0.014]
const DEFAULT_EYES: Scan['eyes'] = { iris: [0.105, 0.047, 0.02], rim: [0.023, 0.01, 0.005], white: [0.56, 0.52, 0.49] }

function joined(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

function joinedTriangles(a: ArrayLike<number>, b: ArrayLike<number>, shift: number): Uint32Array {
  const out = new Uint32Array(a.length + b.length)
  out.set(a)
  for (let i = 0; i < b.length; i++) out[a.length + i] = b[i] + shift
  return out
}

/** The skin of the catalogue whose mean colour looks most like the person's. */
function nearest<T extends { color: string }>(skins: T[], tone: Vec3): T {
  const want = linearToLab(...tone)
  const far = ({ color }: T) => {
    const lab = linearToLab(...([1, 3, 5].map((i) => srgbToLinear(parseInt(color.slice(i, i + 2), 16) / 255)) as Vec3))
    return Math.hypot(lab[0] - want[0], lab[1] - want[1], lab[2] - want[2])
  }
  return skins.reduce((a, b) => (far(b) < far(a) ? b : a))
}

/** Middle length of the strands in metres. */
function lengthOf(strands: Strands | null): number {
  if (!strands) return 0
  const { count, points, positions } = strands
  const some = Array.from({ length: Math.min(count, 400) }, (_, i) => strandLength(positions, points, Math.floor((i * count) / Math.min(count, 400))))
  return some.sort((a, b) => a - b)[some.length >> 1]
}

function meanColour({ colors }: Strands): Vec3 {
  const sum: Vec3 = [0, 0, 0]
  let count = 0
  for (let i = 0; i + 2 < colors.length; i += 3 * 37) {
    for (let c = 0; c < 3; c++) sum[c] += colors[i + c] / 255
    count++
  }
  return sum.map((v) => v / count) as Vec3
}
