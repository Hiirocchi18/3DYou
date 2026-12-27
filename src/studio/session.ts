/**
 * Keeps the 3D view in step with the document. The session compares the version on screen with the newest one
 * and does the least work that leads there: colours are uniforms, a body slider carries clothes along and has
 * them cut again once it rests, and only a new garment starts a fitting.
 *
 * Every part fails on its own. A hair style that cannot be loaded leaves a message behind and the avatar alone.
 */
import { BufferAttribute, Vector3 } from 'three/webgpu'
import type { StoreApi } from 'zustand'
import type { AvatarSpec, HairSpec, OutfitItem } from '@/avatar/spec'
import type { AvatarState } from '@/avatar/store'
import type { FittedGarment, GarmentPart, Performance, Scan } from '@/avatar/types'
import { averageShape, type BodyModel, type BodyShape, type Expression } from '@/body/BodyModel'
import { BONE_COUNT, SIDES, type Pose, type Side } from '@/body/skeleton'
import type { FaceUnit } from '@/body/sliders'
import { add, type Vec3 } from '@/core/vec'
import { figureOf, type Figure } from '@/fit/figure'
import { BAREFOOT, stanceOf, standIn } from '@/fit/shoeStance'
import type { HairView } from '@/hair'
import { copyPose, newPose } from '@/motion/fk'
import type { Performer } from '@/motion'
import type { AvatarView, Shot, Stage } from '@/render'
import { adjustToPose, changesBetween, sameCut, type Shown } from './changes'
import { farEnough, fitPerson, photographerView, portraitView, shownPart, type Fit } from './framing'
import { FreshShade } from './freshShade'
import { volumeUnder } from './hats'
import { photoPart, type PhotoPart, type PhotoSquare } from './photoParts'
import type { Engine } from './engine'
import { standUp } from './standing'
import { measureBody } from '@/body/measure'
import type { Part, StudioState } from './state'
import { uncover } from './uncover'

/** A body slider rests when it has not moved for this long, in milliseconds. */
const REST = 260
/** Nothing is worth keeping the curtain closed longer than this, in milliseconds. */
const PATIENCE = 25_000
/** But nobody should be seen before the clothes and the hair are on, and a slow device takes its time. Workers that break are noticed at once. */
const DRESSING = 100_000

const NOWHERE: Vec3 = [0, 0, 0]

type Cloth = ReturnType<Engine['cloth']>

export interface SessionOptions {
  store: StoreApi<AvatarState>
  status: StoreApi<StudioState>
  engine: Engine
  /** Aborted when the page no longer wants this session. */
  signal?: AbortSignal
}

/** Waits for something that is good to have. A worker that never answers must not keep the curtain closed. */
async function inTime(work: Promise<unknown>, patience = PATIENCE): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([work, new Promise((resolve) => (timer = setTimeout(resolve, patience)))])
  } finally {
    clearTimeout(timer)
  }
}

const NOTHING: ReadonlySet<string> = new Set()
const namesOf = (items: readonly OutfitItem[]): ReadonlySet<string> => new Set(items.map((i) => i.garment))

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

export class StudioSession {
  readonly stage: Stage
  readonly model: BodyModel
  readonly view: AvatarView
  readonly performer: Performer
  readonly hair: HairView

  private shown: Shown | null = null
  private readonly stop: (() => void)[] = []
  private disposed = false

  /** What is worn, as it was fitted. */
  garments: FittedGarment[] = []
  /** What the last fitting was for, whether it went well or not. */
  private aimed: { items: OutfitItem[]; body: AvatarSpec['body']; likeness: number; scan: Scan | null } | null = null
  private fitting: { items: OutfitItem[]; abort: AbortController; run: Promise<void> } | null = null
  private restTimer: ReturnType<typeof setTimeout> | undefined
  private measureTimer: ReturnType<typeof setTimeout> | undefined
  private heights: { key: string; at: number[] } | null = null
  private cloths: Cloth[] = []
  private lift = 0
  private readonly freshShade = new FreshShade()
  /** Volume that the hair was last asked for. */
  private volume = 0
  /** How high heels are. Clips are made for flat feet. */
  stance = BAREFOOT
  /** How far the chest is from where the photo has it, because the legs below it were a guess. */
  private raised: Vec3 = NOWHERE
  /** How the photo is framed while comparing, and what for. */
  private framed: { key: string; fit: Fit } | null = null

  private residual: { of: Scan | null; share: number; values: Float32Array | null } = { of: null, share: 1, values: null }
  /** What the loose clothes of the photo hide, and which clothes the body on screen has been shaped for. */
  private under: { of: Scan | null; figure: Figure | null } = { of: null, figure: null }
  private covering: ReadonlySet<string> = new Set()
  private readonly face: Expression = {}
  private readonly acting: Performance = { pose: newPose(), face: this.face, gaze: { yaw: 0, pitch: 0 }, planted: { l: true, r: true } }
  private readonly eye = new Vector3()
  private readonly eyes: Vec3 = [0, 0, 0]
  private readonly borrowed = new Map<string, Scan>()
  private first: Promise<unknown>[] | null = []
  private turning: { rate: number } | null = null
  private request: Record<Part, number> = { body: 0, skin: 0, outfit: 0, hair: 0, motion: 0, hands: 0 }

  /** Loads everything an avatar needs and shows the document of the store. Rejects only when nothing can be drawn at all. */
  static async open(canvas: HTMLCanvasElement, options: SessionOptions): Promise<StudioSession> {
    const { engine, status, signal } = options
    const files = { stage: [0, 0], body: [0, 0] }
    const count = (name: keyof typeof files) => (loaded: number, total: number) => {
      files[name] = [loaded, total]
      if (!signal?.aborted) status.setState({ bytes: { loaded: files.stage[0] + files.body[0], total: files.stage[1] + files.body[1] } })
    }
    const [stage, model] = await Promise.allSettled([engine.stage(canvas, count('stage')), engine.body(count('body'))])
    if (stage.status === 'fulfilled' && (model.status === 'rejected' || signal?.aborted)) stage.value.dispose()
    signal?.throwIfAborted()
    if (stage.status === 'rejected') throw stage.reason
    if (model.status === 'rejected') throw new Error('The body could not be loaded. Check your connection and try again.', { cause: model.reason })
    const session = new StudioSession(stage.value, model.value, options)
    try {
      await session.settled()
    } catch (error) {
      session.dispose()
      throw error
    }
    return session
  }

  private constructor(
    stage: Stage,
    model: BodyModel,
    private readonly options: SessionOptions,
  ) {
    const { engine, store, status } = options
    this.stage = stage
    this.model = model
    try {
      this.view = engine.view(model, stage)
      const { spec, scan } = store.getState()
      this.covering = namesOf(spec.outfit)
      this.view.setShape(spec.body, this.offsets(spec, scan, this.covering))
      this.performer = engine.performer(this.view.rig, { model, positions: this.view.basePositions })
      this.hair = engine.hair(stage, model)
      this.hair.onScalp = (...scalp) => this.view.setScalp(...scalp)
      this.view.setHair(this.hair.object, () => this.hair.strands())
      this.sync()
    } catch (error) {
      stage.dispose()
      throw error
    }
    this.stop.push(
      stage.onFrame((dt) => this.frame(dt)),
      stage.onLost(() => status.setState({ phase: 'lost' })),
    )
    if (typeof ResizeObserver === 'undefined') return
    const size = new ResizeObserver(() => this.room())
    size.observe(stage.canvas)
    this.stop.push(() => size.disconnect())
  }

  private pictures: Promise<unknown> = Promise.resolve()
  /** Nobody wants a picture taken in the middle of a blink. */
  private awake = false

  /** Resolves when the first version of the avatar is complete, or good enough to show. */
  private async settled(): Promise<void> {
    const parts = this.first ?? []
    this.first = null
    await inTime(Promise.allSettled(parts), DRESSING)
    this.options.signal?.throwIfAborted()
    if (this.disposed) return
    this.performer.finish()
    this.frame(0)
    this.welcome(false)
    await inTime(this.view.shaded())
  }

  // --- following the document ---

  /** Runs part of the work and turns its failure into a state of that part. */
  private track(part: Part, work: () => Promise<unknown> | void, failure: string): void {
    const { status } = this.options
    const request = ++this.request[part]
    const latest = () => !this.disposed && request === this.request[part]
    const failed = (error: unknown) => {
      if (!latest() || isAbort(error)) return
      console.warn(failure, error)
      status.getState().part(part, { state: 'failed', message: failure })
    }
    try {
      const running = work()
      if (!running) return status.getState().part(part, { state: 'ready' })
      status.getState().part(part, { state: 'busy' })
      const done = running.then(() => latest() && status.getState().part(part, { state: 'ready' }), failed)
      this.first?.push(done)
    } catch (error) {
      failed(error)
    }
  }

  /** Brings the view up to date with the document. Called before every picture; costs nothing when nothing changed. */
  sync(): void {
    const { spec, scan, home } = this.options.store.getState()
    const before = this.shown
    if (this.disposed || (before && before.spec === spec && before.scan === scan)) return
    const to = { spec, scan }
    this.shown = to
    const c = changesBetween(before, to)
    if (this.options.status.getState().comparing) {
      // whoever changes something wants to see the avatar, not the photo
      this.options.status.setState({ comparing: false })
      c.clip = true
      this.welcome()
    }

    // undo can lead back to before the posing began, where the points would bend a movement instead of a pose
    if (this.options.status.getState().posing && spec.motion.clip !== 'pose') this.options.status.setState({ posing: false })

    if (c.scan) {
      this.view.setScan(scan)
      this.borrowed.clear()
      this.covering = namesOf(spec.outfit)
    }
    if (c.shape) this.track('body', () => this.shape(spec, scan), 'The body could not be changed.')
    if (c.outfit || c.shape) this.dress(c.shape && !!before && !c.scan)
    if (c.look)
      this.track('skin', () => {
        this.view.setLook(spec)
        return before?.spec.skin.source === spec.skin.source && !c.scan ? undefined : this.view.ready
      }, 'This skin could not be loaded.')
    if (c.hair || (c.outfit && this.volume !== volumeUnder(spec.outfit, home.outfit, scan, spec.hair.volume))) this.groom(spec)
    if (c.scene) this.light(spec)
    if (c.life) this.performer.setLife({ breathing: spec.motion.breathing, blink: spec.face.blink })
    if (c.playing) this.performer.playing = spec.motion.playing
    if (c.adjust) this.performer.setAdjust(spec.motion.clip === 'pose' ? {} : spec.motion.adjust)
    if (c.clip || c.pose) this.move(spec, scan, !before || c.pose)
    else if (c.speed) this.performer.setSpeed(spec.motion.speed)
    if (c.hands.l || c.hands.r)
      this.track('hands', () => Promise.all(SIDES.map((side) => (c.hands[side] ? this.performer.hand(side, spec.motion.hands[side], before ? 0.3 : 0) : null))), 'This hand movement could not be loaded.')
  }

  /** The scan's fine offsets, scaled by the likeness. */
  private likeness(scan: Scan | null, share: number): Float32Array | null {
    const { residual: r } = this
    if (!scan?.residual.length || share <= 0) return null
    if (share >= 1) return scan.residual
    if (r.of !== scan || r.share !== share || !r.values) this.residual = { of: scan, share, values: scan.residual.map((v) => v * share) }
    return this.residual.values
  }

  private figure(scan: Scan | null): Figure | null {
    if (this.under.of !== scan) {
      this.under = { of: scan, figure: null }
      try {
        this.under.figure = scan && figureOf(this.model, scan)
      } catch (error) {
        console.warn('What the clothes of the photo hide stays unknown', error)
      }
    }
    return this.under.figure
  }

  /**
   * What the body of the document lacks. In the clothes of the photo it is the body of the photo; without the loose ones,
   * which hid it, it is the figure that was likely under them.
   */
  private offsets(spec: AvatarSpec, scan: Scan | null, worn: ReadonlySet<string>): Float32Array | null {
    const own = this.likeness(scan, spec.likeness)
    const more = this.figure(scan)?.offsets(spec.body, worn)
    return more ? (own ? more.map((v, i) => v + own[i]) : more) : own
  }

  private shape(spec: AvatarSpec, scan: Scan | null): void {
    const { view, model } = this
    view.setShape(spec.body, this.offsets(spec, scan, this.covering))
    this.performer.setRig(view.rig, { model, positions: view.basePositions })
    this.hair.setBody(view.basePositions, view.rig)
    this.measureTimer ??= setTimeout(() => this.measure(), this.first ? 0 : 90)
  }

  /** Takes a few milliseconds, so it runs a few times per second while a slider moves. */
  private measure(): void {
    this.measureTimer = undefined
    const { spec, scan } = this.options.store.getState()
    // a tape goes around the body, not around the coat
    const body = this.figure(scan) ? this.model.shape(spec.body, this.offsets(spec, scan, NOTHING)) : this.view.basePositions
    this.options.status.setState({ measurements: measureBody(this.model, body) })
  }

  private groom(spec: AvatarSpec): void {
    const { scan, hair, home } = this.options.store.getState()
    const volume = volumeUnder(spec.outfit, home.outfit, scan, spec.hair.volume)
    this.volume = volume
    const look: HairSpec = { ...spec.hair, volume, physics: spec.hair.physics && spec.motion.physics }
    const own = hair[look.style]
    this.track('hair', () => {
      if (look.style.startsWith('mesh:')) {
        if (!own) throw new Error('The hair is missing')
        return this.hair.setSpec({ ...look, style: 'photo' }, this.lend(look.style, scan))
      }
      return this.hair.setSpec(look, scan)
    }, 'This hair could not be loaded. The one before stays on.')
  }

  /** Hair from a person's own mesh takes the way of hair from a photo: strands on the body the project started with. */
  private lend(id: string, scan: Scan | null): Scan {
    let made = this.borrowed.get(id)
    if (!made) {
      const strands = this.options.store.getState().hair[id]
      made = { ...(scan ?? NO_PHOTO), id: `${scan?.id ?? ''}${id}`, hair: strands }
      this.borrowed.set(id, made)
    }
    return made
  }

  private light({ scene }: AvatarSpec): void {
    const { scan } = this.options.store.getState()
    this.stage.setScene(scene.light === 'photo' && !scan ? { ...scene, light: 'studio' } : scene, scan?.light)
  }

  private move({ motion }: AvatarSpec, scan: Scan | null, atOnce: boolean): void {
    this.freshShade.begin()
    this.track('motion', () => {
      if (motion.clip === 'pose') return this.performer.hold(adjustToPose(motion.adjust), atOnce ? 0 : 0.35)
      if (motion.clip === 'photo') {
        if (scan && scan.pose.q.length === BONE_COUNT) {
          const standing = standUp(this.view.rig, scan.pose, scan.camera)
          this.raised = standing?.shift ?? NOWHERE
          return this.performer.hold(standing?.pose ?? scan.pose, atOnce ? 0 : 0.45)
        }
        return this.performer.play('pose-relaxed', { fade: atOnce ? 0 : 0.45 })
      }
      return this.performer.play(motion.clip, { speed: motion.speed, fade: atOnce ? 0 : 0.45 })
    }, 'This movement could not be loaded. Choose it again to retry.')
  }

  // --- clothes ---

  private get wearer() {
    return { model: this.model, positions: this.view.basePositions }
  }

  /** Clothes move with a changing body at once and are cut again when it rests. */
  private dress(bodyMoves: boolean): void {
    if (bodyMoves) {
      this.calm()
      try {
        this.options.engine.followBody(this.garments, this.view.basePositions)
        for (const { parts } of this.garments)
          for (const part of parts) {
            const at = this.view.garmentMesh(part)?.geometry.attributes.position
            if (at) at.needsUpdate = true
          }
      } catch (error) {
        console.warn('Clothes could not follow the body', error)
      }
      this.fitting?.abort.abort()
      clearTimeout(this.restTimer)
      this.restTimer = setTimeout(() => this.fit(), REST)
      return
    }
    // a fitting for the body still in motion follows anyway
    const { open } = this.options.store.getState()
    const wanted = this.shown!.spec.outfit
    if (this.fitting && !sameCut(this.fitting.items, wanted) && (!open || open.done)) this.fitting.abort.abort()
    clearTimeout(this.restTimer)
    this.fit()
  }

  /** One fitting at a time. Whatever changed meanwhile is fitted afterwards. */
  private fit(): void {
    if (this.fitting || this.disposed) return
    const abort = new AbortController()
    const items = this.shown!.spec.outfit
    const run = this.fitNow(items, abort.signal)
    this.fitting = { items, abort, run }
    this.track('outfit', () => run, 'The clothes could not be fitted.')
    const done = () => {
      this.fitting = null
      const { shown, aimed } = this
      if (this.disposed || !shown) return
      const { outfit, body, likeness } = shown.spec
      if (abort.signal.aborted || !aimed || aimed.items !== outfit || aimed.body !== body || aimed.likeness !== likeness || aimed.scan !== shown.scan) {
        clearTimeout(this.restTimer)
        this.restTimer = setTimeout(() => this.fit(), abort.signal.aborted && aimed?.body !== body ? REST : 0)
      }
    }
    run.then(done, done)
  }

  private async fitNow(items: OutfitItem[], signal: AbortSignal): Promise<void> {
    const { engine, status } = this.options
    const { spec, scan } = this.shown!
    const scans = Object.fromEntries((scan?.garments ?? []).map((g) => [g.id, g]))
    this.aimed = { items, body: spec.body, likeness: spec.likeness, scan }
    // without the coat of the photo there is another body, and both change in the same picture
    const covering = namesOf(items)
    const other = !!this.figure(scan)?.hiders.some((id) => covering.has(id) !== this.covering.has(id))
    const wearer = other ? { model: this.model, positions: this.model.shape(spec.body, this.offsets(spec, scan, covering)) } : this.wearer
    let garments: FittedGarment[]
    try {
      garments = await engine.fitOutfit(items, wearer, { scans, signal })
    } catch (error) {
      if (isAbort(error) || signal.aborted) throw error
      // one of them is broken: find out which, and wear the others
      const good: OutfitItem[] = []
      const bad: string[] = []
      for (const item of items) {
        try {
          await engine.fitOutfit([item], wearer, { scans, signal })
          good.push(item)
        } catch (reason) {
          if (isAbort(reason) || signal.aborted) throw reason
          console.warn(`"${item.garment}" could not be fitted`, reason)
          bad.push(item.garment)
        }
      }
      if (!bad.length) throw error
      garments = await engine.fitOutfit(good, wearer, { scans, signal })
      status.getState().say(bad.length === 1 ? 'One piece of clothing could not be loaded, so it is left out. Put it on again to retry.' : 'Some clothes could not be loaded, so they are left out. Put them on again to retry.', 'warn')
    }
    signal.throwIfAborted()
    if (this.disposed) return
    this.calm()
    this.covering = covering
    if (other) this.shape(this.shown!.spec, scan)
    uncover(this.view.root, this.garments, garments)
    this.garments = garments
    this.view.setGarments(garments)
    // hands rest on a coat, not inside it
    this.performer.wear(garments)
    this.stance = stanceOf(garments.filter((g) => g.slot === 'shoes').flatMap((g) => g.parts.map((p) => p.mesh)), this.view.rig)
    this.lift = this.stance.raise.l || this.stance.raise.r ? this.stance.depth : engine.soleDepth(garments)
    for (const { parts } of garments)
      for (const part of parts) {
        const at = this.view.garmentMesh(part)?.geometry.attributes.position
        if (at) at.needsUpdate = true
      }
    this.hair.setGarments(garments).catch((error: unknown) => console.warn('Hair could not be laid on the clothes', error))
    this.loosen()
  }

  /** Gives skirts and coats their own movement. */
  private loosen(): void {
    const { engine } = this.options
    for (const garment of this.garments) {
      try {
        const cloth = engine.cloth(garment, this.wearer)
        if (!cloth.active) continue
        for (const { part, positions } of cloth.parts) this.view.garmentMesh(part)?.geometry.setAttribute('position', new BufferAttribute(positions, 3))
        this.cloths.push(cloth)
      } catch (error) {
        console.warn(`"${garment.id}" stays stiff`, error)
      }
    }
  }

  /** Ends the movement of cloth: meshes show the shape they were cut in. */
  private calm(): void {
    for (const { parts } of this.cloths) for (const { part } of parts) this.restore(part)
    this.cloths = []
  }

  private restore(part: GarmentPart): void {
    this.view.garmentMesh(part)?.geometry.setAttribute('position', new BufferAttribute(part.mesh.positions, 3))
  }

  // --- every picture ---

  private frame(dt: number): void {
    if (this.disposed) return
    this.sync()
    if (!this.shown) return
    const { spec, scan } = this.shown
    const { view, performer, acting } = this
    const { comparing, posing } = this.options.status.getState()
    const still = comparing || posing
    view.root.position.y = comparing ? 0 : this.lift
    if (this.turning) view.root.rotation.y += this.turning.rate * dt
    const gaze = comparing ? 'photo' : spec.face.gaze
    if (gaze === 'camera' && !this.turning && !posing) {
      view.root.worldToLocal(this.eye.copy(this.stage.camera.position))
      this.eyes[0] = this.eye.x
      this.eyes[1] = this.eye.y
      this.eyes[2] = this.eye.z
      performer.lookAt(this.eyes)
    } else performer.lookAt(null)
    const live = performer.update(still ? 0 : dt)
    this.express(live.face, spec, scan, still)
    acting.pose = live.pose
    const share = gaze === 'photo' && scan ? 1 : 0
    acting.gaze.yaw = (still ? 0 : live.gaze.yaw) + share * (scan?.gaze.yaw ?? 0)
    acting.gaze.pitch = (still ? 0 : live.gaze.pitch) + share * (scan?.gaze.pitch ?? 0)
    acting.planted.l = live.planted.l
    acting.planted.r = live.planted.r
    standIn(this.stance, view.rig, acting.pose, acting.planted)
    view.apply(acting)
    // naming the same light again makes the view work out what of it gets where
    if (!still && performer.playing && performer.duration > 0 && this.stage.quality !== 'high' && this.freshShade.due(dt, view.skin)) view.setEnvironment(this.stage.environment, this.stage.eyeLight, this.stage.softLight)
    if (this.cloths.length) {
      const moves = spec.motion.physics && !still
      if (moves) this.stage.touch()
      for (const cloth of this.cloths) {
        if (moves) cloth.step(dt, view.skin)
        else cloth.settle(view.skin)
        for (const { part } of cloth.parts) {
          const mesh = view.garmentMesh(part)
          if (mesh) mesh.geometry.attributes.position.needsUpdate = true
        }
      }
    }
    this.hair.update(dt, view.skin)
    if (comparing) this.framePhoto()
  }

  /** The expression of the photo, the one set by hand, and blinks on top. */
  private express(blinks: Expression, spec: AvatarSpec, scan: Scan | null, still: boolean): void {
    const { face } = this
    for (const unit in face) face[unit as FaceUnit] = 0
    const share = this.options.status.getState().comparing ? 1 : spec.face.photo
    if (scan && share > 0) for (const unit in scan.expression) face[unit as FaceUnit] = (scan.expression[unit as FaceUnit] ?? 0) * share
    for (const unit in spec.face.expression) face[unit as FaceUnit] = Math.min(1, Math.max(0, (face[unit as FaceUnit] ?? 0) + (spec.face.expression[unit as FaceUnit] ?? 0)))
    if (still) return
    for (const unit in blinks) {
      const lids = unit === 'eyeBlinkLeft' || unit === 'eyeBlinkRight'
      face[unit as FaceUnit] = Math.max(face[unit as FaceUnit] ?? 0, lids && this.awake ? 0 : (blinks[unit as FaceUnit] ?? 0))
    }
  }

  // --- what the interface asks for ---

  show(shot: Shot, animate = true): void {
    this.options.status.setState({ shot })
    this.room()
    if (shot === 'full') this.showWhole(animate)
    else this.stage.show(shot, this.view, animate)
  }

  /** The hand that was given something to do, from its own side. Both share a picture when they are close together. */
  showHand(side: Side | 'both'): void {
    const marks = this.view.landmarks()
    const [left, right] = marks.hands
    if (side === 'both' && left.distanceTo(right) < 0.36) return this.show('hands')
    const hand = side === 'l' ? left : right
    // the stage goes to the first of two hands that are far apart, and stands to the left of the body for it
    const seen = { ...marks, hands: [hand, hand.clone().setY(hand.y + 9)], bodyTurn: marks.bodyTurn - (side === 'l' ? 0 : 1.5) }
    this.options.status.setState({ shot: 'hands' })
    this.room()
    this.stage.show('hands', Object.create(this.view, { landmarks: { value: () => seen } }) as AvatarView)
  }

  /**
   * How an avatar is seen first: as far as the photo showed the person, and otherwise as a whole. Somebody who gave a
   * portrait knows that portrait, and everything below it is a guess.
   */
  welcome(animate = true): void {
    const camera = this.photographer()
    const marks = camera && this.view.landmarks()
    if (!camera || !marks || shownPart(camera, marks).whole) return this.show('full', animate)
    this.options.status.setState({ shot: 'photo' })
    this.room()
    this.showFrom(portraitView(camera, marks), animate)
  }

  /** The camera of the photo while the avatar stands as in the photo. It goes along when unseen legs are stood upright. */
  private photographer(): Scan['camera'] | null {
    const { scan, spec } = this.options.store.getState()
    const camera = scan && spec.motion.clip === 'photo' ? this.view.photoCamera : null
    return camera && { ...camera, position: add(camera.position, this.raised) }
  }

  private showFrom(camera: Scan['camera'], animate: boolean): void {
    // the stage reads nothing but these two from a view when it frames a picture
    this.stage.show('photo', Object.create(this.view, { photoCamera: { value: camera } }) as AvatarView, animate)
  }

  /**
   * The whole figure. In the pose of the photo it is seen from where the photographer stood, only framed closer: the
   * same perspective is half of the likeness, and comparing with the photo then does not jump to another place. A
   * portrait is taken from too close for that.
   */
  private showWhole(animate: boolean): void {
    const { view, stage } = this
    const camera = this.photographer()
    if (!camera || !farEnough(camera, view.landmarks())) return stage.show('full', view, animate)
    this.showFrom(photographerView(camera, view.landmarks()), animate)
  }

  /** Leaves space above and below the figure for the bars that lie on the stage. */
  private room(): void {
    const { camera, canvas } = this.stage
    if (this.options.status.getState().comparing) return
    if (this.framed) camera.clearViewOffset()
    this.framed = null
    const h = canvas.clientHeight
    const bars = h < 480 ? 72 : 82
    // a whole figure fills 86 % of the height by itself
    const zoom = !h ? 1 : Math.min(1, Math.max(0.6, (h - 2 * bars) / (0.862 * h)))
    if (camera.zoom === zoom) return
    camera.zoom = zoom
    camera.updateProjectionMatrix()
  }

  /** While comparing, the person fills the stage. The camera crops its picture instead of moving, which would shift the perspective. */
  private framePhoto(): void {
    const { camera, canvas } = this.stage
    const { clientWidth: width, clientHeight: height } = canvas
    const { photoCamera } = this.view
    if (!photoCamera || !height) return
    const key = `${width} ${height} ${camera.fov.toFixed(4)}`
    if (this.framed?.key === key) return
    const fit = fitPerson(photoCamera, this.view.landmarks(), { width, height }, height / 2 / Math.tan((camera.fov * Math.PI) / 360) / photoCamera.focal)
    this.framed = { key, fit }
    camera.zoom = fit.scale
    camera.setViewOffset(width, height, fit.x, fit.y, width, height)
  }

  /** Resolves when nothing is being loaded, sewn or grown any more, so that no picture shows an avatar without its clothes. */
  private async complete(): Promise<void> {
    const { status } = this.options
    const busy = () => !this.disposed && Object.values(status.getState().parts).some((part) => part.state === 'busy')
    if (!busy()) return
    let stop: () => void = () => undefined
    await inTime(new Promise<void>((resolve) => (stop = status.subscribe(() => busy() || resolve()))))
    stop()
  }

  /** A picture of the stage in any size. */
  still(options: Parameters<Stage['still']>[0]): Promise<Blob> {
    // one after the other, because the stage makes one at a time
    const made = this.pictures.then(async () => {
      this.frame(0)
      await this.complete()
      this.awake = true
      try {
        this.frame(0)
        return await this.stage.still(options)
      } finally {
        this.awake = false
      }
    })
    this.pictures = made.catch(() => undefined)
    return made
  }

  /** The pose on screen, as a copy that can be edited. */
  pose(): Pose {
    return copyPose(this.acting.pose)
  }

  /** The body at another standing height. Height is linear in its control on either side of the middle, so three samples are enough. */
  withHeight(body: BodyShape, metres: number): BodyShape {
    const { model } = this
    const key = JSON.stringify([{ ...body.macros, height: 0 }, body.details])
    if (this.heights?.key !== key) {
      const { spec, scan } = this.options.store.getState()
      const offsets = this.likeness(scan, spec.likeness)
      this.heights = { key, at: [0, 0.5, 1].map((height) => model.height(model.shape({ ...body, macros: { ...body.macros, height } }, offsets))) }
    }
    const [low, middle, high] = this.heights.at
    const t = metres < middle ? (0.5 * (metres - low)) / (middle - low) : 0.5 + (0.5 * (metres - middle)) / (high - middle)
    return { ...body, macros: { ...body.macros, height: Math.min(1, Math.max(0, t)) } }
  }

  /** Shows the avatar exactly as the photo has it, without touching the document. */
  compare(on: boolean): void {
    const { status, store } = this.options
    const { scan } = store.getState()
    if (!scan || status.getState().comparing === on || !this.shown) return
    status.setState({ comparing: on })
    if (on) {
      if (scan.pose.q.length === BONE_COUNT) this.performer.hold(scan.pose, 0)
      this.performer.finish()
      this.frame(0)
      this.stage.show('photo', this.view, false)
      this.framePhoto()
    } else {
      this.move(this.shown.spec, scan, true)
      this.welcome()
    }
  }

  /** Where the photo lies on the canvas while comparing, in CSS pixels. */
  photoFrame(): { left: number; top: number; width: number; height: number } | null {
    const { scan } = this.options.store.getState()
    if (!scan || !this.framed) return null
    const { clientWidth: w, clientHeight: h } = this.stage.canvas
    const { camera } = scan
    const { fit } = this.framed
    const scale = (fit.scale * h) / 2 / Math.tan((this.stage.camera.fov * Math.PI) / 360) / camera.focal
    return { left: w / 2 - camera.cx * scale - fit.x, top: h / 2 - camera.cy * scale - fit.y, width: camera.width * scale, height: camera.height * scale }
  }

  /** How far across the stage the face is, from 0 to 1. */
  across(): number {
    const { camera } = this.stage
    camera.updateMatrixWorld()
    return (this.view.joint('head', new Vector3()).project(camera).x + 1) / 2
  }

  /** Where something the person wears is in the photo. */
  photoPart(part: PhotoPart): PhotoSquare | null {
    const { scan } = this.options.store.getState()
    return scan && photoPart(scan, this.view.rig, part)
  }

  /** Plays a movement that has ended once more. */
  replay(): void {
    if (this.shown) this.move(this.shown.spec, this.shown.scan, false)
  }

  /** Turns and raises the view and comes closer, for people who use the keyboard. */
  look(around: number, above: number, zoom: number): void {
    const { camera, canvas } = this.stage
    const { x, y, z } = camera.position
    if (around) camera.position.set(x * Math.cos(around) + z * Math.sin(around), y, z * Math.cos(around) - x * Math.sin(around))
    if (above) camera.position.y = Math.min(4, Math.max(0.05, y + above * camera.position.length()))
    if (!zoom) return
    // the stage keeps its orbit controls to itself, but they listen to the wheel
    const box = canvas.getBoundingClientRect()
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: zoom, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, cancelable: true }))
  }

  /** Records what is on the stage. With `turn` the avatar makes one full turn, as on a turntable. */
  async film({ seconds, turn, fps = 30 }: { seconds: number; turn: boolean; fps?: number }, onProgress?: (share: number) => void): Promise<Blob> {
    const { root } = this.view
    this.options.status.setState({ filming: true })
    this.performer.seek(0)
    if (turn) this.turning = { rate: (2 * Math.PI) / seconds }
    try {
      return await this.stage.record({ seconds, fps }, onProgress)
    } finally {
      this.turning = null
      root.rotation.y = 0
      this.options.status.setState({ filming: false })
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    clearTimeout(this.restTimer)
    clearTimeout(this.measureTimer)
    this.fitting?.abort.abort()
    for (const stop of this.stop) stop()
    this.cloths = []
    this.view.setHair(null)
    this.hair.dispose()
    this.stage.dispose()
  }
}

const nothing = { width: 1, height: 1, data: new Uint8ClampedArray(4) }

/** Stands in for a photo when a project without one wears hair from a mesh. Only the shape and the hair are read. */
const NO_PHOTO: Scan = {
  id: 'none', photo: nothing, shape: averageShape(), residual: new Float32Array(0), pose: { hip: [0, 0, 0], q: [] }, expression: {}, gaze: { yaw: 0, pitch: 0 },
  camera: { width: 1, height: 1, focal: 1, cx: 0.5, cy: 0.5, position: [0, 1, 5], rotation: [0, 0, 0, 1] }, light: new Float32Array(27),
  body: { color: nothing, normal: null, extra: null }, eyes: { iris: [0, 0, 0], rim: [0, 0, 0], white: [0, 0, 0] },
  tones: { skin: [0, 0, 0], lips: [0, 0, 0], hair: [0, 0, 0], brows: [0, 0, 0] }, garments: [], hair: null, beard: null, notes: [],
}
