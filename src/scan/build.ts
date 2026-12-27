/**
 * From the reading of a photo to a finished scan, in four steps: body and face, clothes, hair, colours. Runs in a
 * worker of its own and, for tests, in Node.
 */
import type { Glint, PhotoHairInput, Scan, ScanGarment, ScanNote, Strands } from '@/avatar/types'
import { bakeClothes, type ClothesBake } from '@/bake/clothes'
import { coatIn, underCoat } from '@/bake/coat'
import { hiddenSleeves } from '@/bake/sleeves'
import { least, lightOn, shade, turnLight, type PersonLight } from '@/bake/light'
import { underLight } from '@/bake/whites'
import { readLook } from '@/bake/look'
import { collarInside } from '@/bake/openShirt'
import { Shot } from '@/bake/shot'
import type { SkinPhoto } from '@/bake/seen'
import { heldIn } from '@/bake/held'
import { castShadows } from '@/bake/shadows'
import { bakeGlasses } from '@/bake/glasses'
import { garmentOfHat, hairUnderHat, pressHair, shapeOfHat, spareHat, type HatPlace } from '@/bake/hatOn'
import { behindHairline } from '@/bake/roots'
import { bakeSkin, beardShare } from '@/bake/skin'
import { bristles, stubbleOf } from '@/bake/stubble'
import { unroll } from '@/bake/unroll'
import { bakeGloves } from '@/bake/glove'
import { findGloves, withHands, type Gloves } from '@/bake/gloveFind'
import { bakeWrists } from '@/bake/wrist'
import { averageShape, SKIN_VERTS, type BodyModel, type Expression } from '@/body/BodyModel'
import { eyeOf, PUPIL } from '@/body/eyes'
import { BONE, BONES, skinMatrices, toPose, TWISTS } from '@/body/skeleton'
import { RenderSurface } from '@/body/surface'
import { distanceTo, linearToLab, samplePlane, srgbToLinear, type Plane, type Rgba } from '@/core/image'
import { skinPositions, triangulate } from '@/core/mesh'
import { projectPoints, rasterTriangles, type PhotoCamera } from '@/core/raster'
import { add, mul, qFromVector, qInv, qMul, rotate, type Quat, type Vec3 } from '@/core/vec'
import { fitBody, uprightOf, type BodyFit, type BodyOptions } from '@/fit/body'
import { lensOf } from '@/fit/lens'
import { fitCloth, type ClothFit } from '@/fit/cloth'
import { fitFace, fitGaze, sightOf } from '@/fit/face'
import { placeFeet, type FeetFit } from '@/fit/feet'
import { withStraps } from '@/fit/shoeOpen'
import { findGarments } from '@/fit/garments'
import { traceGlasses } from '@/fit/glasses'
import { groundOf } from '@/fit/ground'
import { distinctHands, fitHands } from '@/fit/hands'
import type { HumanState } from '@/fit/human'
import { armOnClothes, type Layer } from '@/fit/onCloth'
import { unpose } from '@/fit/patch'
import { normalsOf, shellOf, TRUNK, type SuitLayout } from '@/fit/shell'
import { joinHead } from '@/fit/neck'
import { settleLips } from '@/fit/lips'
import type { HatShape } from '@/fit/hat'
import { armsBehindHat } from '@/fit/hatArms'
import { fitPortrait, type CloseUp } from '@/fit/portrait'
import { shodFeet } from '@/fit/shoeFoot'
import { fitSkin, OPENINGS } from '@/fit/skin'
import type { Lean } from '@/fit/complete'
import { fitSkirt, type SkirtFit } from '@/fit/skirt'
import { materialMap, measureSurface, viewCamera, type MeasuredSurface } from '@/fit/surface'
import { loose, steadyEars, unfold } from '@/fit/unfold'
import { readWorn, type Worn } from '@/fit/worn'
import { strandsFromPhoto } from '@/hair/fromPhoto'
import { strandLength } from '@/hair/strands'
import { blackOf } from '@/photo/black'
import { coverOn, coversOf, eyewearOn, reliefOver, visibleFace, type Cover, type Covers } from '@/photo/covers'
import { findHat, hatCover, readAsHair, type Hat } from '@/photo/hat'
import { showsHips } from '@/photo/portrait'
import { pixelsPerMetre } from '@/photo/scale'
import { readMouth, type MouthLook } from '@/photo/teeth'
import type { Detail, FaceResult, Reading, View } from '@/photo/types'
import { measureBody } from '@/body/measure'
import type { ScanAnswers } from '.'
import { MouthOpening } from '@/render/mouthLight'
import { faceColours, type MouthShot } from './colours'
import { lookOnEye } from './eyeLook'
import { glintOf, usualGlint } from './glint'
import { atRest, movedWorld, placeInWorld, shoesOn, turnOf } from './frame'
import { measuredTapes, type Tape } from './marks'
import type { Spares } from './outfit'
import { remarksOn } from './remarks'

const STRANDS = 48000
/** Share of wrong pixels in the outline of the shoes from which on their shape is an estimate, and the note about it (not yet a part of `ScanNote`). */
const VAGUE = 0.135
const SHOES_GUESSED = 'shoes-guessed' as string as ScanNote
/** Metres from the middle of the head to the cheeks, and how far they have to be off before the pose of the head is corrected. */
const HEAD_FRONT = 0.07
const LEANING = 0.002
const SKIN_MAP = 2048
/** Hair shorter than this is drawn on the scalp as well. */
const CROPPED = 0.013
/** Radius of an iris in pixels from which on the photo shows the shape of what shines on it. */
const LARGE = 9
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
  /** The head from the closer photo, when there is one that fits. */
  closeUp: CloseUp | null
  /** Size of the head and length of the neck beyond the controls. */
  offsets: Float32Array
  /** How the feet stand, and the measures of their shoes. */
  feet: FeetFit | null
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

type PortraitSkin = SkinPhoto & { share: Float32Array; covers: Covers }

export class ScanBuilder {
  private body!: Body
  private light!: PersonLight
  private cloth!: ClothFit
  /** The clothes in the pose of the photo, in camera space. */
  private worn: Layer = { points: new Float32Array(0), triangles: [], bones: [], weights: [] }
  private garments: ScanGarment[] = []
  /** The view of the body as the networks see it, before clothes and arms were told apart. */
  private uncorrected: View | null = null
  private gloves: { found: Gloves; shot: Shot } | null = null
  private strands: { hair: Strands | null; beard: Strands | null } = { hair: null, beard: null }
  private readonly triangles: Uint32Array
  private readonly reading: Reading
  /** What the photo shows between the lips. */
  private readonly mouth: MouthLook | null
  /** Glasses and a mask over the face, and how much they cover a pixel of the detail image. */
  private readonly covers: Covers
  private readonly covered: Cover | null
  /** A hat, a cap or a beanie: where the photo shows it, and its shape on this head. */
  private readonly hat: Hat | null
  private hatShape: HatShape | null = null
  /** Straps on the feet that the networks took for skin. */
  private readonly sandals: boolean

  constructor(
    private readonly assets: BuildAssets,
    photo: Reading,
    private readonly answers: ScanAnswers,
    /** Share of the current step that is done. May throw to stop. */
    private readonly report: (share: number) => void = () => {},
  ) {
    this.triangles = triangulate(assets.model.quads)
    this.hat = findHat(photo.head, photo.face, photo.pose)
    // a hat hides the head as hair does
    const reading = this.hat ? readAsHair(photo, this.hat) : photo
    const { face, detail, portrait } = reading
    this.covers = coversOf(reading.head, face)
    const [worn, hat] = [coverOn(this.covers, reading), this.hat && hatCover(this.hat, detail)]
    this.covered = worn && hat ? (x, y) => Math.max(worn(x, y), hat(x, y)) : (worn ?? hat)
    const lips = (face: FaceResult, detail: Detail, covers: Covers) => (covers.mask ? visibleFace(face, covers) : settleLips(visibleFace(face, covers), detail))
    // sandals that the networks take for bare feet
    const strapped = withStraps(reading.body, reading.pose, pixelsPerMetre(reading.pose))
    this.sandals = strapped !== null
    this.reading = { ...reading, body: strapped ?? reading.body, face: face && lips(face, detail, this.covers), portrait: portrait && { ...portrait, face: lips(portrait.face, portrait.detail, coversOf(portrait.head, portrait.face)) } }
    this.mouth = this.covers.mask ? null : this.reading.face && readMouth(this.reading.face, detail)
  }

  /** Camera, pose, build, face and the surface of the skin. Returns the tapes with their lengths. */
  shape(tapes: Tape[]): Tape[] {
    const { model } = this.assets
    const fit = this.fit()
    this.report(0.7)
    this.body = this.surface(fit)
    this.light = lightOn(this.reading.body, fit.mask, this.answers.skin)
    this.report(1)
    const { height, shoulders } = measureBody(model, this.body.rest)
    return measuredTapes(tapes, fit.state.rig, fit.state.world, fit.camera, { height, shoulders })
  }

  /** The body of the controls in the pose of the photo. */
  private fit(): Fit {
    const { assets, answers } = this
    const { model } = assets
    const reading = { ...this.reading, hands: distinctHands(this.reading.hands, this.reading.pose, pixelsPerMetre(this.reading.pose)) }
    const start = averageShape()
    start.macros.age = 0.55
    if (answers.frame !== null) start.macros.frame = answers.frame
    // shoulders and hips tell it together: a portrait alone would lead to one end or the other by chance
    const told = answers.frame === null && showsHips(reading.pose, reading)
    const options = { start, frameSpread: told ? 0.3 : 0.12, height: answers.height }
    const { camera, mask, state, touches } = this.throughRightLens(reading, options)
    let { shape, world, rig } = state
    let expression: Expression = {}
    let size = 1
    const closeUp = reading.portrait ? fitPortrait({ model, portrait: reading.portrait, shape, triangles: this.triangles }) : null
    if (closeUp) shape = closeUp.shape
    if (reading.face) ({ shape, expression, world, size } = fitFace({ model, face: reading.face, camera, shape, rig, world, known: closeUp && offsetsOf(closeUp) }))
    const joined = joinHead(model, shape, { rig, world }, size)
    ;({ rig, world } = joined)
    if (this.hat) armsBehindHat(world, camera, this.hat, reading.hands)
    // a hand that was not found cannot be in front of the face, unless it lies on the head, and hardly beside the person
    const { crop, size: side, classes } = reading.body
    const k = side / (2 * crop.half)
    fitHands(rig, world, camera, reading.hands, (x, y) => {
      const [u, v] = [(x - crop.cx + crop.half) * k, (y - crop.cy + crop.half) * k]
      return u < 0 || v < 0 || u >= side || v >= side ? 0 : 1.4 * samplePlane(classes.faceSkin, u, v) + 0.3 * (1 - samplePlane(mask, u, v))
    }, { l: !!touches.l, r: !!touches.r })
    return this.withFeet({ camera, mask, expression, closeUp, feet: null, offsets: joined.offsets, state: { ...state, shape, rig, world, matrices: skinMatrices(rig, world) } })
  }

  /** The body fit. When the file does not name the lens, the ground below the shoes tells it, and the fit goes on with that one. */
  private throughRightLens(reading: Reading, options: Omit<BodyOptions, 'onRound'>): BodyFit {
    const { model } = this.assets
    const during = (from: number, to: number) => (round: number, rounds: number) => this.report(0.6 * (from + ((to - from) * round) / rounds))
    if (reading.focal !== null) return fitBody(model, reading, { ...options, onRound: during(0, 1) })
    const rough = fitBody(model, reading, { ...options, rounds: 4, onRound: during(0, 0.45) })
    const { rig, world, shape } = rough.state
    const [l, r] = [27, 28].map((i) => reading.pose[i]?.visibility ?? 0)
    const person = groundOf(uprightOf(rough.state))
    const feet = l > 0.5 && r > 0.5 ? placeFeet({ model, rest: model.shape(shape), rig, world: { q: world.q.slice(), p: world.p.slice() }, camera: rough.camera, view: reading.body, mask: rough.mask, triangles: this.triangles, up: person, seen: { l, r } }) : null
    const lens = rough.camera.focal / Math.max(reading.width, reading.height)
    const middle = mul(add(world.p[BONE.foot_l], world.p[BONE.foot_r]), 0.5)
    const focal = feet?.feet.l && feet.feet.r ? lensOf({ feet: middle, floor: feet.up, person, lens }) : lens
    return fitBody(model, { ...reading, focal }, { ...options, from: { x: rough.x, focal: rough.camera.focal }, onRound: during(0.6, 1) })
  }

  /** Sets the feet, in their shoes, on those in the photo. */
  private withFeet(fit: Fit): Fit {
    const { reading, triangles } = this
    const { model } = this.assets
    const { rig, world, shape } = fit.state
    const rest = model.shape(shape).map((v, i) => v + fit.offsets[i])
    const [l, r] = [27, 28].map((i) => reading.pose[i]?.visibility ?? 0)
    const feet = placeFeet({ model, rest, rig, world, camera: fit.camera, view: reading.body, mask: fit.mask, triangles, up: groundOf(uprightOf(fit.state)), seen: { l, r } })
    return { ...fit, feet, state: { ...fit.state, matrices: skinMatrices(rig, world) } }
  }

  /** Whether the shoes are more of a guess than a likeness: straps of which only the front was seen, or feet that hide each other. */
  private guessedShoes(): boolean {
    const { feet } = this.body
    return this.garments.some(({ slot }) => slot === 'shoes') && (this.sandals || (feet !== null && feet.miss[1] > VAGUE))
  }

  /** The same person, whose head is held as the relief of the face tells, and not only its marks. */
  private leaning(fit: Fit, { shift, yaw, roll }: Lean): Fit {
    const { state, offsets } = fit
    const { rig, world, shape } = state
    const { head } = BONE
    const skin = qMul(world.q[head], qInv(rig.rest[head]))
    const turned = { q: world.q.slice(), p: world.p.slice() }
    turned.q[head] = qMul(qMul(skin, qFromVector([0, yaw, roll])), rig.rest[head])
    turned.p[head] = add(world.p[head], rotate(skin, [shift, 0, 0]))
    const joined = joinHead(this.assets.model, shape, { rig, world: turned }, 1, offsets)
    return { ...fit, offsets: joined.offsets, state: { ...state, rig: joined.rig, world: joined.world, matrices: skinMatrices(joined.rig, joined.world) } }
  }

  /** What the photo shows beyond the controls. */
  private surface(fit: Fit, sure = false): Body {
    const { assets, reading, triangles } = this
    const { model } = assets
    const { camera, mask, state, closeUp, offsets } = fit
    const { shape, matrices } = state
    const rest = model.shape(shape).map((v, i) => v + offsets[i])
    const pose = (from: Float32Array, look: Expression) => skinPositions(model.express(from.slice(), look), model.skinBones, model.skinWeights, matrices)
    // what the closer photo has shown of the head stays as it is
    const known = closeUp && offsetsOf(closeUp)
    const start = known ? rest.map((v, i) => v + known[i]) : rest
    const posed = pose(start, fit.expression)
    const over = (view: View) => reliefOver(this.covers, reading.head, reading.face, view)
    const head = measureSurface(reading.head, reading.head.matte, camera, posed, triangles, 0.1, over(reading.head))
    const body = measureSurface(reading.body, mask, camera, posed, triangles, 0.16, over(reading.body))
    const { residual, expression, seen, lean } = fitSkin({ model, rest: start, posed, expression: fit.expression, matrices, triangles, camera, head, body: { surface: body, mask }, face: reading.face, mouth: this.mouth, kept: closeUp?.share })
    // offsets that turn the whole head belong to its pose: at rest it would look aside
    if (!sure && !known && reading.face && Math.abs(lean.yaw) * HEAD_FRONT + Math.abs(lean.shift) > LEANING) return this.surface(this.leaning(fit, lean), true)
    if (known) for (let i = 0; i < residual.length; i++) residual[i] += known[i]
    steadyEars(model, rest, residual, seen)
    unfold({ model, rest, residual, expression, free: loose(model, rest) })
    if (fit.feet && !fit.feet.bare) shodFeet(model, state.rig, rest, residual, fit.feet, SKIN_VERTS)
    const ownRest = rest.map((v, i) => v + residual[i])
    for (let i = 0; i < residual.length; i++) residual[i] += offsets[i]
    const own = { rest: ownRest, posed: pose(ownRest, expression) }
    return { ...fit, expression, rest, posed, own, points: own.posed.slice(0, SKIN_VERTS * 3), head, body, residual }
  }

  /** Cuts the clothes of the photo into garments that can be worn, with their textures. */
  clothes(): void {
    const { assets, body: b, light, reading, report, triangles } = this
    const { model, suit } = assets
    // the later steps read the corrected classes as well, except for wrists: to clothes a bracelet is a part of the arm
    this.uncorrected = reading.body
    this.handsOf(reading)
    const { crop, size } = reading.body
    const shoulder = (b.state.rig.joints.upperarm_l[1] + b.state.rig.joints.upperarm_r[1]) / 2
    const worn = readWorn({ view: reading.body, mask: b.mask, camera: viewCamera(b.camera, crop, size), points: b.points, triangles, height: (v) => b.own.rest[v * 3 + 1], bones: model.skinBones, crotch: b.state.rig.joints.thigh_l[1] - 0.07, shoulder })
    reading.body = worn.view
    const { view, mask } = worn
    this.cloth = this.wrap(worn)
    report(0.3)

    this.worn = { points: this.cloth.points, triangles: this.cloth.patch.triangles, bones: this.cloth.patch.bones, weights: this.cloth.patch.weights }
    this.armsForward([this.worn])
    const { patch, points } = this.cloth
    const smooth = unpose(this.cloth.body, patch.bones, patch.weights, b.state.matrices)
    const outer = unpose(points, patch.bones, patch.weights, b.state.matrices)
    const plain = shellOf(patch, suit.pieces, suit.layout, smooth)
    const camera = viewCamera(b.camera, crop, size)
    const height = Float32Array.from({ length: patch.triangles.length / 3 }, (_, t) => (smooth[patch.triangles[t * 3] * 3 + 1] + smooth[patch.triangles[t * 3 + 1] * 3 + 1] + smooth[patch.triangles[t * 3 + 2] * 3 + 1]) / 3)
    const { garments, skirt, hem, coat: open } = findGarments({ view, mask, materials: materialMap(view.classes), camera, points: joined(b.points, points), triangles: joinedTriangles(triangles, patch.triangles, b.points.length / 3), first: triangles.length / 3, partOf: plain.partOf, height, crotch: plain.crotch, within: this.cloth.within })
    if (!garments.length) return report(1)
    report(0.4)

    // what hangs across both legs gets a shape of its own
    const hung = skirt < 0 ? null : fitSkirt({ model, shell: plain, cloth: this.cloth, body: smooth, outer, rest: b.rest, matrices: b.state.matrices, worn, camera, share: garments[skirt].share, hem })
    const dim = light.light.map((v) => v / light.exposure)
    const common = { garments, crop, rest: b.own.rest, skin: triangles, light: dim }
    const shoes = b.feet && !b.feet.bare ? { fit: b.feet, rig: b.state.rig, matrices: b.state.matrices, rest: b.own.rest, model, skinVertices: SKIN_VERTS, points: b.points, triangles } : null
    /** What the photo shows on one surface, and the garments that are cut from it. */
    const layer = ({ shell, body, outer, points: posed }: Omit<SkirtFit, 'from'>, skirt: { from: number; garment: number; coat?: boolean } | null) => {
      const unrolled = unroll(shell, body, outer, skirt)
      const shot = new Shot(reading.detail, b.camera, reading, joined(b.points, posed), joinedTriangles(triangles, shell.triangles, b.points.length / 3))
      const looks = readLook({ shell, unrolled, points: posed, normals: normalsOf(shell, posed), shot, light: dim, garments, crop, hands: this.aroundHands(shot), limbs: worn.limbs })
      return { looks, bake: (more: Partial<ClothesBake>) => bakeClothes({ ...common, shell, unrolled, looks, shot, body, outer, pose: (at) => skinPositions(at, shell.bones, shell.weights, b.state.matrices), ...more }) }
    }
    const first = hung ?? { shell: plain, body: smooth, outer, points }
    this.worn = { points: first.points, triangles: first.shell.triangles, bones: first.shell.bones, weights: first.shell.weights }
    report(0.45)

    const { looks, bake } = layer(first, hung && { from: hung.from, garment: skirt })
    // an open coat hangs around the legs in a layer of its own, and what is worn below it is whole
    const over = garments.findIndex((g) => g.slot === 'top')
    const coat = !hung ? coatIn(looks, garments, plain.crotch) : open !== null && over >= 0 ? { garment: over, hem: open } : null
    const tails = coat && fitSkirt({ model, shell: plain, cloth: this.cloth, body: smooth, outer, rest: b.rest, matrices: b.state.matrices, worn, camera, share: garments[coat.garment].share, hem: coat.hem, level: true, under: hung })
    if (coat && tails) underCoat(looks, coat.garment)
    report(0.6)
    // the top in an open shirt is made as if there were no shirt
    const shirt = garments.findIndex((g) => g.slot === 'outer')
    const inner = shirt < 0 ? -1 : garments.findIndex((g) => g.slot === 'top')
    if (inner >= 0) collarInside(looks[TRUNK], shirt, inner)
    const beneath = shirt < 0 ? null : structuredClone(looks)
    const made = bake({ shoes, wanted: (g) => g !== inner && !(coat && tails && g === coat.garment) })
    if (beneath) {
      const hidden = hiddenSleeves(beneath, shirt)
      underCoat(beneath, shirt, true)
      made.push(...bake({ shoes: null, looks: beneath, wanted: (g) => g === inner, hidden }))
    }
    if (coat && tails) made.push(...layer(tails, { from: tails.from, garment: coat.garment, coat: true }).bake({ shoes: null, wanted: (g) => g === coat.garment }))
    // each was made by itself, and an open jacket also lies over a shirt that hangs out below it
    const top = made.find((g) => g.slot === 'top')
    for (const g of made) if (top && g.slot === 'outer') g.layer = Math.max(g.layer, top.layer + 1)
    this.garments = made.map((g) => underLight(g, light.exposure))
    // skirts and coats have got shapes of their own meanwhile
    this.armsForward(this.garments.filter((g) => g.slot !== 'shoes').map((g) => ({ points: skinPositions(atRest(g, b.own.rest), g.bones, g.weights, b.state.matrices), triangles: g.indices, bones: g.bones, weights: g.weights })))
    report(1)
  }

  /** Brings hands and bare forearms that the photo shows in front of the clothes on which they lie. Skin and clothes in the pose of the photo move along. */
  private armsForward(clothes: Layer[]): void {
    const { body: b, reading, triangles } = this
    const { model } = this.assets
    const { rig, world, matrices } = b.state
    const arm = { model, rig, camera: b.camera, view: reading.body, points: b.points, clothes }
    if (!(['l', 'r'] as const).filter((side) => armOnClothes(arm, world, side)).length) return
    const before = matrices.slice()
    matrices.set(skinMatrices(rig, world))
    const moved = (points: Float32Array, { bones, weights }: Pick<Layer, 'bones' | 'weights'>) => skinPositions(unpose(points, bones, weights, before), bones, weights, matrices)
    const skin = { bones: model.skinBones, weights: model.skinWeights }
    b.posed = moved(b.posed, skin)
    b.own.posed = moved(b.own.posed, skin)
    b.points = b.own.posed.slice(0, SKIN_VERTS * 3)
    this.cloth = { ...this.cloth, body: moved(this.cloth.body, this.cloth.patch), points: moved(this.cloth.points, this.cloth.patch) }
    this.worn = { ...this.worn, points: moved(this.worn.points, this.worn) }
    if (this.gloves) this.gloves.shot = new Shot(reading.detail, b.camera, reading, b.points, triangles)
  }

  /** Finds the gloves of the person. From here on they count as hands before the clothes, and are worn as a garment of their own. */
  private handsOf(reading: Reading): void {
    const { body: b, triangles } = this
    const shot = new Shot(reading.detail, b.camera, reading, b.points, triangles)
    const found = findGloves({ reading, shot, metre: pixelsPerMetre(reading.pose) })
    if (!found) return
    this.gloves = { found, shot }
    for (const view of ['body', 'head'] as const) reading[view] = withHands(reading[view], reading.detail, found)
  }

  /** The second skin over body, arms and legs, brought to the outline and the folds of the clothes. */
  private wrap(worn: Worn): ClothFit {
    const { body: b, triangles } = this
    return fitCloth({ model: this.assets.model, rest: b.rest, posed: b.posed, matrices: b.state.matrices, skinTriangles: triangles, worn, camera: b.camera })
  }

  /** Grows hair and beard as the photo shows them. */
  hair(): void {
    const { assets, body: b, light } = this
    const input: PhotoHairInput = { model: assets.model, head: b.head, body: b.body, posed: b.own.posed, rest: b.own.rest, matrices: b.state.matrices, light: light.light }
    const { hat } = this
    this.hatShape = hat && shapeOfHat(this.hatPlace(hat))
    this.strands = strandsFromPhoto(hat ? hairUnderHat(input, hat, this.triangles) : input, { strands: STRANDS })
    if (this.hatShape) pressHair(this.strands.hair, this.hatShape, this.hatShape.middle)
    this.report(1)
  }

  private hatPlace(hat: Hat): HatPlace {
    const { body: { camera, own, state }, reading, triangles } = this
    return { hat, view: reading.head, camera, rest: own.rest, triangles, matrices: state.matrices }
  }

  /** Skin, eyes and everything that is left. */
  async paint(photo: Rgba, id: string): Promise<Scan & Spares> {
    const { assets, body: b, light, reading, report, strands } = this
    const { model } = assets
    const { face, detail } = reading
    const [tone] = light.albedo
    const shot = this.skinShot()
    report(0.2)
    const base = await assets.loadSkin(nearest(assets.skins, tone).file)
    report(0.3)
    const surface = new RenderSurface(model.quads, SKIN_VERTS, { bones: model.skinBones, weights: model.skinWeights }, { quads: model.uvQuads, uvs: model.uvs })
    const tips = (hand: Float32Array | null) => (hand ? [4, 8, 12, 16, 20].map((id): [number, number] => [(hand[id * 3] - detail.x) * detail.scale, (hand[id * 3 + 1] - detail.y) * detail.scale]) : [])
    const held = heldIn(shot, light.onSkin, tone, b.points, this.handTriangles().map((triangles, k) => ({ triangles, tips: tips(reading.hands[k ? 'r' : 'l']) })))
    const covers = [held, this.covered, this.gloves?.found.at].filter((cover) => !!cover)
    const covered: Cover | null = covers.length ? (x, y) => covers.reduce((most, cover) => Math.max(most, cover(x, y)), 0) : null
    const beard = this.beardOn(shot, b.points, light.onSkin, covered)
    const cast = castShadows({ shot, detail, light: light.onSkin, tone, face, points: b.points, triangles: this.triangles, beard, covered })
    const photoSkin: SkinPhoto = { points: b.points, shot, detail, light: light.onSkin, face, tone, cast, beard, covered, black: blackOf(detail.image) }
    const near = b.closeUp && this.portraitSkin(b.closeUp)
    const hair = strands.hair ? meanColour(strands.hair) : null
    const body = bakeSkin({ model, surface, photo: photoSkin, light: light.light, closeUp: near, base, size: SKIN_MAP, shortHair: lengthOf(strands.hair) < CROPPED, behind: behindHairline(b.own.rest, strands.hair), hair })
    report(0.9)

    const { rig, world } = b.state
    const seen = (id: number) => reading.pose[id].visibility
    const up = b.feet?.up ?? groundOf(uprightOf(b.state), Math.min(1, Math.max(seen(27), seen(28)) * 1.3))
    const shoes = shoesOn(this.garments, b.own.rest, rig, b.state.matrices)
    const placement = placeInWorld(rig, world, up, shoes.points.reduce(joined, b.points), shoes.lift)
    const glasses = this.glasses(shot)
    const hands = { model, joints: rig.joints, rest: b.own.rest, points: b.points, triangles: this.triangles, light: light.light }
    const gloves = this.gloves && bakeGloves({ ...hands, surface, shot: this.gloves.shot }, this.gloves.found)
    const wristShot = new Shot(detail, b.camera, { ...reading, body: this.uncorrected ?? reading.body }, b.points, [])
    const wrists = gloves ? [gloves] : bakeWrists({ ...hands, shot: wristShot })
    const hat = this.hat && this.hatShape && garmentOfHat(this.hatPlace(this.hat), this.hatShape, { shot, detail, light: light.light, model })
    // what sits on the head but cannot be copied comes from the wardrobe
    const spare = this.hat && !hat && spareHat(this.hatPlace(this.hat), this.hatShape?.kind ?? null, !!reading.face, { shot, detail, light: light.light })
    const { gaze, eyes, shade, lips, brows } = this.features(shot, tone, cast.brows, near, placement.turn)
    const scale = photo.width / reading.width
    return {
      id,
      photo,
      shape: b.state.shape,
      ...(this.answers.frame !== null && { framed: true }),
      residual: b.residual,
      pose: toPose(rig, movedWorld(world, placement)),
      expression: b.expression,
      gaze,
      camera: { width: photo.width, height: photo.height, focal: b.camera.focal * scale, cx: b.camera.cx * scale, cy: b.camera.cy * scale, position: placement.shift, rotation: placement.turn },
      light: turnLight(light.light, placement.turn),
      body,
      eyes,
      ...(shade && { shade }),
      tones: { skin: tone, lips: lips ?? [tone[0] * 0.8, tone[1] * 0.55, tone[2] * 0.58], hair: hair ?? brows ?? DARK, brows: brows ?? hair ?? DARK },
      garments: [...this.garments, ...wrists, ...(glasses ? [glasses] : []), ...(hat ? [hat] : [])],
      hair: strands.hair,
      beard: strands.beard,
      notes: [...remarksOn(reading, turnOf(rig, world, 'spine_03'), !!b.closeUp, this.covers), ...(this.guessedShoes() ? [SHOES_GUESSED] : [])],
      ...(spare && { spare: [spare] }),
    }
  }

  /** The person's own glasses, if the photo shows them well enough to copy them. */
  private glasses(shot: Shot): ScanGarment | null {
    const { assets: { model }, body: b, covers, light: { light }, reading, triangles } = this
    const shown = eyewearOn(covers, reading)
    if (!shown) return null
    const { rest } = b.own
    // what sits on the head moves as the head does
    const m = b.state.matrices.subarray(BONE.head * 16, BONE.head * 16 + 16)
    const place = new Float64Array(3)
    const sight = ([x, y, z]: Vec3, out: { x: number; y: number }) => {
      shot.place(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], place)
      ;[out.x, out.y] = place
      return shot.visible(place[0], place[1], place[2])
    }
    const eyes = { l: eyeOf(model, rest, 'l').centre, r: eyeOf(model, rest, 'r').centre }
    const at = (v: number) => Array.from(rest.subarray(v * 3, v * 3 + 3)) as Vec3
    const middle = [0, 1, 2].map((c) => (eyes.l[c] + eyes.r[c]) / 2)
    // the camera is where its own space begins
    const centre = [0, 1, 2].map((r) => m[r] * middle[0] + m[4 + r] * middle[1] + m[8 + r] * middle[2] + m[12 + r])
    const far = Math.hypot(...centre)
    const towards = [0, 1, 2].map((c) => -(m[c * 4] * centre[0] + m[c * 4 + 1] * centre[1] + m[c * 4 + 2] * centre[2]) / far) as Vec3
    const color = (x: number, y: number, out: number[]) => shot.color(x, y, out)
    const input = { sight, towards, shown, color, dark: covers.dark, fine: covers.fine }
    const glasses = traceGlasses({ ...input, rest, triangles, eyes, ears: { l: EARS.l.map(at), r: EARS.r.map(at) } })
    if (!glasses) return null
    const weakest = least(light)
    const lamp = ([x, y, z]: Vec3, out: number[]) => {
      shade(light, m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z, out)
      for (let c = 0; c < 3; c++) out[c] = Math.max(weakest, out[c])
    }
    return bakeGlasses({ ...input, glasses, rest, bridge: BRIDGE, ears: EARS, lamp })
  }

  /** Eyes, lips and brows: their colours, where the eyes look, and how the light of the photo lies on them. `turn` leads from the camera to the world. */
  private features(shot: Shot, tone: Vec3, browAt: (x: number, y: number) => number, near: PortraitSkin | null, turn: Quat): { gaze: Scan['gaze']; eyes: Scan['eyes']; shade?: Scan['shade']; lips: Vec3 | null; brows: Vec3 | null } {
    const { body: b, light: { light }, reading: { face, detail } } = this
    const { model } = this.assets
    const { covers } = this
    const headTurn = turnOf(b.state.rig, b.state.world, 'head')
    const black = blackOf(detail.image)
    const colours = face && faceColours(face, detail, shot, light, tone, browAt, this.betweenLips(headTurn), black, covers)
    const closer = near && faceColours(near.face!, near.detail, near.shot, near.light, tone, near.cast.brows, null, near.black!, near.covers)
    const best = closer && closer.sharpness > (colours?.sharpness ?? 0) ? closer : colours
    const eyes = best?.eyes ?? DEFAULT_EYES
    const known = { eyes, lips: best?.lips ?? null, brows: best?.brows ?? null }
    if (!face || !colours) return { gaze: { yaw: 0, pitch: 0 }, ...known }

    const [left, right] = (['l', 'r'] as const).map((side) => eyeOf(model, b.own.posed, side))
    // the colours tell where the irises are a little better than the network
    const irises = Float32Array.from(face.points)
    for (const [k, id] of [[0, 473], [1, 468]]) {
      const at = colours.parts[k]?.at
      if (at) irises.set([at[0] / detail.scale + detail.x, at[1] / detail.scale + detail.y], id * 3)
    }
    const gaze = covers.dark ? { yaw: 0, pitch: 0 } : fitGaze(irises, b.camera, { l: left.centre, r: right.centre }, left.radius, headTurn)
    const sight = sightOf(gaze, headTurn)
    // the photo shows on large eyes what shape a reflection has, so it belongs to the picture of their light
    const spots = colours.glints.map((spot) => (colours.sharpness < LARGE ? spot : null))
    const marks = model.faceLandmarks(b.points)
    const looks = [left, right].map((eye, k) => {
      const seen = colours.parts[k]
      if (!seen) return null
      const opening = OPENINGS[1 - k].map((id) => Array.from(marks.subarray(id * 3, id * 3 + 3)) as Vec3)
      return lookOnEye({ shot, light, black, seen, glint: spots[k] ?? null, own: { ...eyes, pupil: eyes.pupil ?? PUPIL }, shade: colours.shade.eyes[k], eye, sight, headTurn, opening })
    }) as [Rgba | null, Rgba | null]
    const glints = spots.map((spot, k) => {
      if (spot === undefined) return usualGlint(turnLight(light, turn), colours.shade.eyes[k])
      const glint = spot && glintOf(spot, colours.sharpness, [left, right][k], sight, b.camera)
      return glint && { ...glint, towards: rotate(turn, glint.towards) }
    }) as [Glint | null, Glint | null]
    return { gaze, ...known, shade: { ...colours.shade, glints, looks } }
  }

  /** What the photo shows between the lips, what the avatar would show there in white light, and the light that falls on the teeth of this head. */
  private betweenLips(headTurn: Quat): MouthShot | null {
    if (!this.mouth) return null
    const { own, expression } = this.body
    const { light } = this.light
    const lamp = [1, 1, 1]
    shade(light, ...rotate(headTurn, [0, 0, 1]), lamp)
    const opening = new MouthOpening(this.assets.model)
    opening.setBody(own.rest)
    opening.read(this.assets.model.express(own.rest.slice(), expression))
    return { look: this.mouth, usual: opening.colours(this.mouth), lamp: lamp.map((v) => Math.max(least(light), v)) }
  }

  /** Where a beard darkens the skin, 0 to 1 per vertex: below hairs that were grown, and as stubble. */
  private beardOn(shot: Shot, points: Float32Array, light: Float32Array, covered: Cover | null): Float32Array | null {
    const { model } = this.assets
    const share = this.strands.beard ? 1 : stubbleOf(bristles({ model, points, shot, light, covered }))
    return share > 0.05 ? beardShare(model).map((v) => v * share) : null
  }

  /** The closer photo as a source of skin, with the light measured in it. */
  private portraitSkin({ camera, points, share }: CloseUp): PortraitSkin {
    const { triangles } = this
    const { head, detail, face } = this.reading.portrait!
    const covers = coversOf(head, face)
    const covered = coverOn(covers, { head, detail })
    const { onSkin: light, albedo: [tone] } = lightOn(head, head.matte, this.answers.skin)
    const shot = new Shot(detail, camera, { head, body: head }, points, triangles)
    const beard = this.beardOn(shot, points, light, covered)
    return { points, shot, detail, light, face, tone, share, beard, covers, covered, black: blackOf(detail.image), cast: castShadows({ shot, detail, light, tone, face, points, triangles, beard, covered }) }
  }

  /** The triangles of the skin that belong to the left and to the right hand. */
  private handTriangles(): [number[], number[]] {
    const { skinBones, skinWeights } = this.assets.model
    const names = [...BONES, ...TWISTS.map(([name]) => name)]
    const isHand = (v: number, side: string) => [0, 1, 2, 3].reduce((sum, k) => sum + (HAND.test(names[skinBones[v * 4 + k]]) && names[skinBones[v * 4 + k]].endsWith(side) ? skinWeights[v * 4 + k] : 0), 0) > 0.5
    const out: [number[], number[]] = [[], []]
    const { triangles } = this
    for (let t = 0; t < triangles.length; t += 3) ['_l', '_r'].forEach((side, k) => isHand(triangles[t], side) && out[k].push(triangles[t], triangles[t + 1], triangles[t + 2]))
    return out
  }

  /** Pixels of the detail image within 3 cm of a hand. */
  private aroundHands(shot: Shot): Uint8Array {
    const { body: b } = this
    const list = this.handTriangles().flat()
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
    const { body: b, reading, triangles } = this
    const { points, triangles: t } = this.worn
    const { classes, crop, size } = reading.body
    const at = projectPoints(viewCamera(b.camera, crop, size), points)
    const isCloth = (v: number) => {
      const x = Math.floor(at[v * 3])
      const y = Math.floor(at[v * 3 + 1])
      if (x < 0 || y < 0 || x >= size || y >= size) return false
      return classes.clothes.data[y * size + x] + classes.other.data[y * size + x] > 0.5
    }
    const worn: number[] = []
    for (let i = 0; i < t.length; i += 3) if (isCloth(t[i]) && isCloth(t[i + 1]) && isCloth(t[i + 2])) worn.push(t[i], t[i + 1], t[i + 2])
    return new Shot(reading.detail, b.camera, reading, joined(b.points, points), joinedTriangles(triangles, worn, b.points.length / 3))
  }
}

/** The offsets of the head as far as they are worth something. */
const offsetsOf = ({ residual, share }: CloseUp) => residual.map((v, i) => v * share[(i / 3) | 0])

const DARK: Vec3 = [0.03, 0.02, 0.014]
/** Base vertices that carry glasses: on the bridge of the nose, and on the head beside the tops of the ears. */
const BRIDGE = 132
/** On the head above the ears, behind them and further down. */
const EARS = { l: [7570, 11983, 7580], r: [865, 5383, 875] }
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
