/**
 * Plays movement on one body. Every frame: sample the clip or held pose, rebuild it on the avatar
 * (solve.ts), cross-fade with what came before, add the visitor's own adjustments, hands and small signs of
 * life, and settle feet, arms and gaze last, so that nothing slides, sinks or passes through the body.
 */
import type { Performance } from '@/avatar/types'
import type { BodyModel, Expression } from '@/body/BodyModel'
import { BONE, BONES, type Pose, type Rig, type Side, type WorldPose } from '@/body/skeleton'
import { add, dist, ease, len, qAxis, qFromVector, qInv, qMul, rotate, sub, type Quat, type Vec3 } from '@/core/vec'
import { clipTime, sampleClip, type Clip } from './clip'
import { bodyFigure, lowest, scaleFigure, type Figure, type Worn } from './figure'
import { blendInto, blendPoseInto, carry, copy3, copy4, copyPose, fk, localize, mulInto, newPose, newWorld } from './fk'
import { HandLayers } from './handLayers'
import { breath, drift, Follower, randomFrom, Saccades, share, Blinker } from './life'
import { AVERAGE, clipInfo, IDLE, loadClip, MANNEQUIN } from './library'
import { findPose, type StillPose } from './poses'
import { clearArms, newSolved, plant, Solver, type Solved } from './solve'

const SIDE_LIST: Side[] = ['l', 'r']
const THIGH: Record<Side, number> = { l: BONE.thigh_l, r: BONE.thigh_r }
const HEAD = BONE.head
const NECK = BONE.neck_01
/** Bones whose adjustment moves the body relative to the feet. */
const LEG = /^(pelvis|thigh|calf|foot|ball)/

interface Layer {
  id: string
  clip: Clip | null
  pose: Pose | null
  /** The body the clip or pose was made for. */
  reference: Figure
  heading: number
  duration: number
  loop: boolean
  still: number
  look: number
  closed: boolean
  time: number
  speed: number
  solved: Solved
  /** Clips that walk on the spot: their feet are meant to move along the ground. */
  onSpot: boolean
  grip: Record<Side, Grip>
}

/** Keeps a standing foot from creeping: how far it is held away from where the clip has it. */
interface Grip {
  last: Vec3
  off: Vec3
  fresh: boolean
}

export interface PlayOptions {
  /** Seconds of cross-fade. */
  fade?: number
  speed?: number
}

/** Performance plus the breath, 0 to 1, for views that also widen the chest or move clothes with it. */
export interface LivePerformance extends Performance {
  breath: number
}

const DEFAULT_FADE = 0.45

export class Performer {
  playing = true

  private figure: Figure
  /** The last figure measured on a mesh, and the mesh to measure once the sliders rest. */
  private measured: Figure = AVERAGE
  private pending: { rig: Rig; model: BodyModel; positions: Float32Array; wait: number } | null = null

  /** The body last given, and what it wears. */
  private body: { rig: Rig; model: BodyModel; positions: Float32Array } | null
  private worn: readonly Worn[] = []

  private readonly solver = new Solver()
  private current: Layer
  private previous: Layer | null = null
  private fade = 1
  private fadeSeconds = DEFAULT_FADE
  private stepping = false
  /** Which feet step in this change. The old walk goes on below it, and a foot that lifts off halfway must not change its way. */
  private readonly steps: Record<Side, boolean | null> = { l: null, r: null }
  /** The layer the visitor asked for. Differs from `current` after a clip that plays once has gone back to the idle. */
  private asked: Layer
  private request = 0

  private readonly pose = newPose()
  private readonly world = newWorld()
  private readonly feet = newSolved().feet
  private readonly out: LivePerformance = { pose: newPose(), face: {}, gaze: { yaw: 0, pitch: 0 }, planted: { l: true, r: true }, breath: 0 }

  private adjust: { bone: number; turn: Quat }[] = []
  private readonly free: Record<Side, boolean> = { l: false, r: false }
  private legsAdjusted = false
  private readonly hands = new HandLayers()

  private breathing = 0.6
  private blinks = true
  private target: Vec3 | null = null
  private clock = 0
  private lungs = 0
  /** Grows from 0 after a pose is set, so that a pose starts exactly as given. */
  private alive = 1
  private readonly random = randomFrom(7)
  private readonly blinker = new Blinker(this.random)
  private readonly saccades = new Saccades(this.random)
  private readonly headYaw = new Follower(0.55)
  private readonly headPitch = new Follower(0.6)
  private attention = 1
  /** The next update lets head and eyes arrive at once. */
  private settled = true

  constructor(rig: Rig, body?: { model: BodyModel; positions: Float32Array }) {
    this.figure = body ? bodyFigure(rig, body.model, body.positions) : scaleFigure(AVERAGE, rig)
    if (body) this.measured = this.figure
    this.body = body ? { rig, ...body } : null
    this.hands.refit(this.figure)
    this.current = this.asked = this.stand()
  }

  /**
   * The body changed. With its mesh the performer also knows how wide hips, belly and hands are; without it these are
   * scaled from the last body it has seen.
   */
  setRig(rig: Rig, body?: { model: BodyModel; positions: Float32Array }): void {
    // stretching the old figure is instant; measuring waits until a slider has stopped moving
    this.figure = scaleFigure(this.measured, rig)
    this.body = body ? { rig, ...body } : null
    this.pending = this.body && { ...this.body, wait: 0.15 }
  }

  /** What the body wears. Hands then rest on the cloth and arms stay out of it. A pose held as it is keeps its angles. */
  wear(garments: readonly Worn[]): void {
    this.worn = garments
    if (!this.body) return
    const { rig, model, positions } = this.body
    const before = this.figure
    this.pending = null
    this.figure = this.measured = bodyFigure(rig, model, positions, garments)
    for (const layer of [this.current, this.previous, this.asked]) if (layer?.reference === before) layer.reference = this.figure
    this.hands.refit(this.figure)
  }

  private measure(): void {
    if (!this.pending) return
    const { rig, model, positions } = this.pending
    this.pending = null
    this.figure = this.measured = bodyFigure(rig, model, positions, this.worn)
    this.hands.refit(this.figure)
  }

  get time(): number {
    const { clip, time } = this.asked
    return clip ? clipTime(clip, time) : 0
  }

  get duration(): number {
    return this.asked.duration
  }

  /** Id of the clip or pose that was asked for last. */
  get playingId(): string {
    return this.asked.id
  }

  /** Plays a clip, or takes up one of the still poses. Resolves once the movement starts. */
  async play(id: string, { fade = DEFAULT_FADE, speed = 1 }: PlayOptions = {}): Promise<void> {
    const request = ++this.request
    const pose = findPose(id)
    if (pose) return this.change(this.still(pose), fade)
    const [clip] = await Promise.all([loadClip(id), id === IDLE ? null : loadClip(IDLE).catch(() => null)])
    if (request !== this.request) return
    if (this.current.id === id && this.current === this.asked) {
      this.current.speed = speed
      if (clip.loop || this.current.time < clip.duration) return
    }
    this.change(this.moving(id, clip, speed), fade)
  }

  setSpeed(speed: number): void {
    this.asked.speed = speed
  }

  /** Takes up a pose made on this body, such as the one in the photo, and stays in it. */
  hold(pose: Pose, fade = DEFAULT_FADE): void {
    this.request++
    const own = copyPose(pose)
    this.settle(own)
    this.change({ ...this.blank('pose'), pose: own, reference: this.figure, heading: headingOf(own), still: 0.8, look: 1 }, fade)
  }

  /** Rotation offsets by bone name, as rotation vectors in the bone's own frame (MotionSpec.adjust). */
  setAdjust(offsets: Partial<Record<string, [number, number, number]>>): void {
    this.adjust = []
    this.legsAdjusted = this.free.l = this.free.r = false
    for (const [name, v] of Object.entries(offsets)) {
      const bone = BONE[name]
      if (bone === undefined || !v || len(v) < 1e-5) continue
      this.adjust.push({ bone, turn: qFromVector(v) })
      if (LEG.test(name)) this.legsAdjusted = true
      if (/^(clavicle|upperarm|lowerarm)/.test(name)) this.free[name.endsWith('_l') ? 'l' : 'r'] = true
    }
  }

  /** Puts a Handcraft animation on one hand, on top of whatever the body does. Null follows the body again. */
  hand(side: Side, id: string | null, fade = 0.3): Promise<void> {
    this.measure()
    return this.hands.play(this.figure, side, id, fade, this.playing)
  }

  setLife({ breathing, blink }: { breathing: number; blink: boolean }): void {
    this.breathing = breathing
    this.blinks = blink
  }

  /** Where to look, in the avatar's space. Null looks straight ahead. */
  lookAt(target: Vec3 | null): void {
    this.target = target ? [...target] : null
  }

  seek(seconds: number): void {
    if (this.current !== this.asked) this.change(this.asked, 0)
    this.asked.time = Math.min(Math.max(0, seconds), this.asked.duration)
    for (const side of SIDE_LIST) this.asked.grip[side].fresh = true
  }

  /** Shows a hand animation at a time of its own. */
  seekHand(side: Side, seconds: number): void {
    this.hands.seek(side, seconds)
  }

  /** Jumps past every running fade and turn of the head, for still pictures. */
  finish(): void {
    this.settled = true
    this.fade = 1
    this.previous = null
    this.alive = 1
    this.measure()
    this.hands.finish()
  }

  private blank(id: string): Layer {
    return { id, clip: null, pose: null, reference: MANNEQUIN, heading: 0, duration: 0, loop: true, still: 0, look: 1, closed: false, time: 0, speed: 1, solved: newSolved(), onSpot: false, grip: { l: newGrip(), r: newGrip() } }
  }

  private moving(id: string, clip: Clip, speed: number): Layer {
    const info = clipInfo(id)
    return { ...this.blank(id), clip, reference: info?.made === 'average' ? AVERAGE : MANNEQUIN, heading: clip.heading, duration: clip.duration, loop: clip.loop, still: info?.still ?? 0, look: info?.look ?? 0, closed: info?.eyes === 'closed', speed, onSpot: Boolean(info?.pace) }
  }

  private still(pose: StillPose): Layer {
    return { ...this.blank(pose.id), pose: pose.pose, reference: pose.made === 'mannequin' ? MANNEQUIN : AVERAGE, heading: headingOf(pose.pose), still: pose.still, look: pose.look, closed: pose.eyes === 'closed' }
  }

  /** What a new avatar does before the first clip has arrived. */
  private stand(): Layer {
    const pose = findPose('pose-relaxed')
    if (!pose) throw new Error('The relaxed pose is missing')
    return this.still(pose)
  }

  private change(next: Layer, fade: number): void {
    this.asked = next
    this.transition(next, fade)
  }

  private transition(next: Layer, fade: number): void {
    if (next === this.current) return
    if (fade <= 0) {
      this.previous = null
      this.fade = 1
      this.alive = 0
    } else {
      if (this.fade < 1) {
        // a change in the middle of a change starts from the picture on screen
        const frozen = this.blank('')
        copyPose(this.pose, frozen.solved.pose)
        for (const side of SIDE_LIST) copyFoot(this.feet[side], frozen.solved.feet[side])
        frozen.still = this.current.still
        frozen.look = this.current.look
        this.previous = frozen
      } else this.previous = this.current
      this.fade = 0
      this.fadeSeconds = fade
      if (next.pose) this.alive = Math.min(this.alive, 0.2)
      this.stepping = !next.clip || next.still >= 0.4
      this.steps.l = this.steps.r = null
    }
    this.current = next
  }

  /** Puts the lowest point of a given pose on the ground, if it is meant to stand there. */
  private settle(pose: Pose): void {
    const world = fk(this.figure.rig, pose, newWorld())
    const low = Math.min(lowest(this.figure, world, 'footL'), lowest(this.figure, world, 'footR'), lowest(this.figure, world, 'body'), lowest(this.figure, world, 'handL'), lowest(this.figure, world, 'handR'))
    if (Math.abs(low) < 0.25 * this.figure.rig.leg) pose.hip[1] -= low / this.figure.rig.leg
  }

  private advance(layer: Layer, dt: number): void {
    if (!layer.clip && !layer.pose) return
    if (layer.clip) {
      if (this.playing) layer.time += dt * layer.speed
      if (layer.clip.loop) layer.time = clipTime(layer.clip, layer.time)
      else layer.time = Math.min(layer.time, layer.duration)
      sampleClip(layer.clip, layer.time, this.pose)
    } else if (layer.pose) copyPose(layer.pose, this.pose)
    this.solver.solve(this.figure, layer.reference, this.pose, layer.heading, layer.solved)
    if (layer.clip && !layer.onSpot) for (const side of SIDE_LIST) this.holdFoot(layer.solved.feet[side], layer.grip[side], dt)
  }

  /** Many clips let standing feet creep by a few centimetres. Here a slow foot on the ground stays where it is. */
  private holdFoot(foot: Solved['feet']['l'], grip: Grip, dt: number): void {
    const { last, off } = grip
    // the ball stays put while the heel comes up, the ankle does not
    const ball = add(foot.p, rotate(foot.q, this.figure.rig.offset[BONE.ball_l]))
    const dx = ball[0] - last[0]
    const dz = ball[2] - last[2]
    copy3(ball, last)
    if (grip.fresh) {
      grip.fresh = false
      off[0] = off[2] = 0
      return
    }
    if (dt <= 0) return
    const { leg } = this.figure.rig
    const slow = 1 - ease((Math.hypot(dx, dz) / dt / leg - 0.25) / 0.4)
    const hold = foot.planted * slow
    const back = hold > 0.5 ? 1 : Math.exp(-dt / 0.12)
    off[0] = (off[0] - dx * hold) * back
    off[2] = (off[2] - dz * hold) * back
    // a foot that wanders far is really going somewhere
    const far = Math.hypot(off[0], off[2]) / (0.05 * leg)
    if (far > 1) {
      off[0] /= far
      off[2] /= far
    }
    foot.p[0] += off[0]
    foot.p[2] += off[2]
    foot.planted *= slow
  }

  /** Advances by dt seconds. The result is reused by the next call: copy what has to be kept. */
  update(dt: number): LivePerformance {
    const step = Math.min(0.1, Math.max(0, dt))
    if (this.pending && (this.pending.wait -= step) <= 0) this.measure()
    this.returnToIdle()
    this.advance(this.current, step)
    if (this.previous) this.advance(this.previous, step)
    this.blend(step)
    this.addAdjustments()
    this.hands.apply(this.pose, step, this.playing ? step * this.asked.speed : 0)
    const lift = this.addLife(step)
    this.settleBody(lift)
    this.addGaze(step)
    localize(this.figure.rig, this.world, this.out.pose)
    this.out.planted.l = this.feet.l.planted > 0.5
    this.out.planted.r = this.feet.r.planted > 0.5
    return this.out
  }

  private returnToIdle(): void {
    const { clip, time, duration } = this.current
    if (!this.playing || !clip || clip.loop || time < duration - 1e-4) return
    const request = this.request
    loadClip(IDLE).then((idle) => {
      if (request === this.request && this.current.clip === clip && this.current.time >= duration - 1e-4) this.transition(this.moving(IDLE, idle, 1), 0.7)
    }, () => undefined)
  }

  private blend(dt: number): void {
    const { previous, current } = this
    if (previous && this.fade < 1) this.fade = Math.min(1, this.fade + dt / this.fadeSeconds)
    if (!previous || this.fade >= 1) {
      this.previous = null
      copyPose(current.solved.pose, this.pose)
      for (const side of SIDE_LIST) copyFoot(current.solved.feet[side], this.feet[side])
      return
    }
    const t = ease(this.fade)
    blendPoseInto(previous.solved.pose, current.solved.pose, t, this.pose)
    for (const side of SIDE_LIST) {
      const a = previous.solved.feet[side]
      const b = current.solved.feet[side]
      const foot = this.feet[side]
      const apart = Math.hypot(a.p[0] - b.p[0], a.p[2] - b.p[2])
      // standing people do not glide into a new stance: one foot steps, then the other
      const steps = (this.steps[side] ??= this.stepping && a.planted > 0.5 && b.planted > 0.5 && apart > 0.02)
      const x = steps ? ease((this.fade - (side === 'l' ? 0.05 : 0.45)) / 0.5) : t
      for (let c = 0; c < 3; c++) foot.p[c] = a.p[c] + (b.p[c] - a.p[c]) * x
      blendInto(a.q, b.q, x, foot.q)
      foot.clear = a.clear + (b.clear - a.clear) * x
      foot.planted = a.planted + (b.planted - a.planted) * x
      if (steps) {
        const rise = Math.min(0.06, apart * 0.35) * 4 * x * (1 - x)
        foot.p[1] += rise
        foot.planted *= 1 - Math.min(1, rise / 0.02)
      }
    }
  }

  private addAdjustments(): void {
    for (const { bone, turn } of this.adjust) mulInto(this.pose.q[bone], turn, this.pose.q[bone])
  }

  private turnLocal(bone: number, axis: Vec3, angle: number): void {
    // trunk frames are aligned with the world at rest, so these axes mean the same for all of them
    if (angle) mulInto(this.pose.q[bone], qAxis(axis, angle), this.pose.q[bone])
  }

  /** Breathing, shifting weight and small drifts. Returns how far the hips move on top of the pose. */
  private addLife(dt: number): Vec3 {
    this.clock += this.playing ? dt : 0
    this.alive = Math.min(1, this.alive + dt / 1.6)
    const t = this.clock
    // about thirteen breaths a minute, each a little different
    this.lungs += (dt / 4.6) * (1 + 0.12 * drift(t, 3))
    const air = breath(this.lungs)
    this.out.breath = air
    const depth = this.breathing * ease(this.alive) * (air - 0.35)
    this.turnLocal(BONE.spine_02, X, -0.012 * depth)
    this.turnLocal(BONE.spine_03, X, -0.024 * depth)
    this.turnLocal(NECK, X, 0.026 * depth)
    this.turnLocal(BONE.clavicle_l, Z, 0.045 * depth)
    this.turnLocal(BONE.clavicle_r, Z, -0.045 * depth)

    const fade = this.previous ? ease(this.fade) : 1
    const still = (this.previous ? this.previous.still * (1 - fade) : 0) + this.current.still * fade
    const w = still * ease(this.alive) * Math.min(1, this.breathing * 1.7)
    if (w < 1e-3) return NOWHERE
    const side = drift(t * 0.55, 1)
    const sway = 0.013 * w * side
    this.turnLocal(BONE.pelvis, Z, -0.014 * w * side)
    this.turnLocal(BONE.spine_01, Z, 0.01 * w * side)
    this.turnLocal(BONE.spine_02, Z, 0.008 * w * side)
    this.turnLocal(BONE.spine_02, Y, 0.014 * w * drift(t * 0.7, 5))
    this.turnLocal(NECK, Z, 0.012 * w * drift(t * 0.9, 8))
    this.turnLocal(HEAD, Y, 0.022 * w * drift(t * 0.8, 11))
    this.turnLocal(HEAD, X, 0.014 * w * drift(t, 13))
    this.turnLocal(BONE.upperarm_l, X, 0.012 * w * drift(t, 17))
    this.turnLocal(BONE.upperarm_r, X, 0.012 * w * drift(t, 19))
    this.turnLocal(BONE.lowerarm_l, X, 0.015 * w * (1 + drift(t, 23)))
    this.turnLocal(BONE.lowerarm_r, X, 0.015 * w * (1 + drift(t, 29)))
    return [sway, -0.002 * w * Math.abs(side), 0.007 * w * drift(t * 0.8, 2)]
  }

  /** Places the body: feet stay where they stand, arms stay outside the trunk. */
  private settleBody(shift: Vec3): void {
    const { figure, world, pose, feet } = this
    const { rig } = figure
    if (this.legsAdjusted) {
      const goal = Math.min(feet.l.clear, feet.r.clear)
      fk(rig, pose, world)
      pose.hip[1] += (goal - Math.min(lowest(figure, world, 'footL'), lowest(figure, world, 'footR'))) / rig.leg
      fk(rig, pose, world)
    } else {
      const seat = Math.min(feet.l.planted, feet.r.planted)
      for (let c = 0; c < 3; c++) pose.hip[c] += (shift[c] * seat) / rig.leg
      fk(rig, pose, world)
      for (const side of SIDE_LIST) plant(figure, world, pose, THIGH[side], feet[side])
      localizeLegs(world, pose)
    }
    if (this.current.reference !== figure || this.previous) clearArms(figure, world, pose, { l: this.free.l ? 0 : 1, r: this.free.r ? 0 : 1 })
  }

  /** Eyes go first, the head follows and takes most of a large turn, and the eyes settle back. */
  private addGaze(dt: number): void {
    const { world, pose, out } = this
    const { rig } = this.figure
    const fade = this.previous ? ease(this.fade) : 1
    const look = (this.previous ? this.previous.look * (1 - fade) : 0) + this.current.look * fade
    const closed = (this.previous?.closed ? 1 - fade : 0) + (this.current.closed ? fade : 0)
    let yaw = 0
    let pitch = 0
    let wanted = 0
    if (this.target) {
      ;[yaw, pitch] = angles(world, rig, this.target)
      // nobody looks over their shoulder for long: beyond a point the gaze returns to the front
      wanted = look * (1 - ease((Math.abs(yaw) - 1.25) / 0.5)) * (1 - ease((Math.abs(pitch) - 0.9) / 0.4))
    }
    const k = this.settled ? 1 : 1 - Math.exp(-dt / 0.25)
    const before = this.attention
    this.attention += (wanted - this.attention) * k
    if (wanted > 0.5 && before < 0.3) this.blinker.hint()
    const a = this.attention
    const toYaw = share(yaw, 0.09, 0.72, 0.85) * wanted
    const toPitch = share(pitch, 0.06, 0.6, 0.4) * wanted
    if (this.settled) {
      this.headYaw.jump(toYaw)
      this.headPitch.jump(toPitch)
      this.settled = false
    }
    const turnYaw = this.headYaw.update(toYaw, dt)
    const turnPitch = this.headPitch.update(toPitch, dt)
    if (Math.abs(turnYaw) + Math.abs(turnPitch) > 1e-4) {
      for (const [bone, part] of [[NECK, 0.45], [HEAD, 0.55]] as const) {
        this.turnLocal(bone, Y, turnYaw * part)
        this.turnLocal(bone, X, -turnPitch * part)
      }
      localHead(world, pose)
      carry(rig, world, BONE.spine_03, pose)
    }
    if (this.target && a > 0.01) [yaw, pitch] = angles(world, rig, this.target)
    this.saccades.update(dt, 1 + 2.2 * (1 - a))
    out.gaze.yaw = share(yaw * a, 0, 1, 0.62) + this.saccades.yaw
    out.gaze.pitch = share(pitch * a, 0, 1, 0.42) + this.saccades.pitch

    const lids = Math.max(closed, this.blinks ? this.blinker.update(dt) : 0)
    const face: Expression = out.face
    face.eyeBlinkLeft = face.eyeBlinkRight = lids
  }
}

const X: Vec3 = [1, 0, 0]
const Y: Vec3 = [0, 1, 0]
const Z: Vec3 = [0, 0, 1]
const NOWHERE: Vec3 = [0, 0, 0]
const newGrip = (): Grip => ({ last: [0, 0, 0], off: [0, 0, 0], fresh: true })

function copyFoot(from: Solved['feet']['l'], to: Solved['feet']['l']): void {
  copy3(from.p, to.p)
  copy4(from.q, to.q)
  to.clear = from.clear
  to.planted = from.planted
}

const LEG_BONES = SIDE_LIST.flatMap((s) => [`thigh_${s}`, `calf_${s}`, `foot_${s}`].map((n) => BONE[n]))
function localizeLegs(world: WorldPose, pose: Pose): void {
  for (const i of LEG_BONES) copy4(qMul(qInv(world.q[/^thigh/.test(BONES[i]) ? 0 : i - 1]), world.q[i]), pose.q[i])
}

/** Arms may have been moved out of the way in world space only, which the head's recalculation must keep. */
function localHead(world: WorldPose, pose: Pose): void {
  for (const side of SIDE_LIST) {
    const clavicle = BONE[`clavicle_${side}`]
    for (let i = clavicle; i <= clavicle + 3; i++) copy4(qMul(qInv(world.q[i === clavicle ? BONE.spine_03 : i - 1]), world.q[i]), pose.q[i])
  }
}

/** Yaw to the avatar's left and pitch up from the front of the head to a target. */
function angles(world: WorldPose, rig: Rig, target: Vec3): [number, number] {
  // the eyes sit about a tenth of a leg length above and in front of the head joint
  const eyes = add(world.p[HEAD], rotate(world.q[HEAD], [0, 0.085 * rig.leg, 0.1 * rig.leg]))
  const d = rotate(qInv(world.q[HEAD]), sub(target, eyes))
  if (dist(target, eyes) < 0.05) return [0, 0]
  return [Math.atan2(d[0], d[2]), Math.atan2(d[1], Math.hypot(d[0], d[2]))]
}

function headingOf(pose: Pose): number {
  const d = rotate(pose.q[0], Z)
  return Math.atan2(d[0], d[2])
}
