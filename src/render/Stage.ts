import { RenderPipeline, Scene, Vector3, WebGPURenderer, type Node, type PerspectiveCamera, type Texture } from 'three/webgpu'
import { dot, float, fract, max, min, mix, screenCoordinate, screenUV, sin, smoothstep, uniform, vec2, vec3, vec4 } from 'three/tsl'
import type { SceneSpec } from '@/avatar/spec'
import type { OnBytes } from '@/core/load'
import { loadAvatarAssets, type AvatarAssets } from './assets'
import type { AvatarView } from './AvatarView'
import { BackdropNode, toScreen } from './backdrops'
import { CameraRig, type Shot } from './camera'
import { pictureBlob, recordCanvas, type RecordOptions, type StillOptions } from './capture'
import { Film } from './film'
import { Floor } from './floor'
import { createLightUniforms, type LightUniforms } from './lightUniforms'
import { LightRig } from './lights'
import { Pace, TIERS, type Quality } from './quality'

export interface StageOptions {
  quality?: Quality
  forceWebGL?: boolean
  onBytes?: OnBytes
  /** Draw only when renderOnce() is called, for tests and thumbnails. */
  manual?: boolean
}

/** Exposures in a picture that is saved, and the milliseconds that slow devices spend on them at most. */
const EXPOSURES = 24
const PATIENCE = 4000

const DEFAULT_SCENE: SceneSpec = { light: 'studio', turn: 0, exposure: 0, backdrop: 'wall', depth: 0.3, grain: 0, vignette: 0 }

/**
 * Film-like curve for skin: straight in the mid tones so that measured colours stay what they are, a soft
 * shoulder that starts late, and highlights that lose only a little saturation, where ACES turns skin orange
 * and AgX turns it grey. The shoulder works on the largest channel to keep the hue.
 */
function filmCurve(c: Node<'vec3'>): Node<'vec3'> {
  const peak = max(max(c.r, c.g), max(c.b, float(1e-5)))
  const knee = float(0.62)
  const over = max(peak.sub(knee), 0)
  const rolled = min(peak, knee).add(over.div(over.div(float(1).sub(knee)).add(1)))
  const kept = c.mul(rolled.div(peak))
  // very bright light burns out towards white. How bright it looks decides, or a red coat would turn pink in the lamp light
  const glow = max(dot(c, vec3(0.2126, 0.7152, 0.0722)).sub(knee), 0)
  const wash = glow.div(glow.add(2.6))
  return mix(kept, vec3(rolled), wash)
}

/** The set: renderer, camera, lights, floor and backdrop. Holds any number of avatars. */
export class Stage {
  readonly scene = new Scene()
  readonly light: LightUniforms = createLightUniforms()
  private readonly views = new Set<AvatarView>()
  private readonly callbacks = new Set<(dt: number, time: number) => void>()
  private readonly lost = new Set<(reason: string) => void>()
  private readonly rig: CameraRig
  private readonly lights: LightRig
  private readonly backdrop = new BackdropNode()
  private readonly floor: Floor
  private readonly pipeline: RenderPipeline
  private readonly film: Film
  private readonly pace: Pace
  private readonly observer: ResizeObserver
  private spec: SceneSpec = DEFAULT_SCENE
  private photoLight: Float32Array | undefined
  private applied = ''
  /** What the last picture was made of, to notice that nothing has moved since. */
  private readonly seen = { camera: new Float32Array(32), moves: -1 }
  private changes = 0
  private width = 1
  private height = 1
  private last = 0
  private time = 0
  private busy = false
  /** The scene stands still for a picture. */
  private held = false
  private disposed = false
  private readonly u = {
    exposure: uniform(1),
    grain: uniform(0),
    vignette: uniform(0),
    seed: uniform(0),
    /** 1 leaves colours as they are, for the light of the photo. */
    plain: uniform(0),
    cut: uniform(0),
  }
  private readonly forward = new Vector3()
  private readonly corner = new Vector3()

  static async create(canvas: HTMLCanvasElement, options: StageOptions = {}): Promise<Stage> {
    const make = async (forceWebGL: boolean) => {
      const renderer = new WebGPURenderer({ canvas, antialias: true, alpha: true, forceWebGL, powerPreference: 'high-performance' })
      await renderer.init()
      return renderer
    }
    let renderer: WebGPURenderer
    try {
      renderer = await make(options.forceWebGL ?? false)
    } catch (cause) {
      throw new Error('This browser cannot draw 3D graphics. Turn on hardware acceleration, or open 3DYou in a current version of Chrome, Edge, Safari or Firefox.', { cause })
    }
    try {
      return new Stage(canvas, renderer, await loadAvatarAssets(options.onBytes), options)
    } catch (error) {
      renderer.dispose()
      throw error
    }
  }

  private constructor(
    readonly canvas: HTMLCanvasElement,
    readonly renderer: WebGPURenderer,
    readonly assets: AvatarAssets,
    options: StageOptions,
  ) {
    renderer.shadowMap.enabled = true
    renderer.setClearColor(0x000000, 0)
    renderer.onDeviceLost = (info) => {
      renderer.setAnimationLoop(null)
      if (!this.disposed) for (const callback of this.lost) callback(info.message ?? 'The graphics device stopped.')
    }
    this.rig = new CameraRig(canvas)
    this.lights = new LightRig(renderer, this.light, this.scene)
    this.floor = new Floor(this.backdrop.shade, this.lights.key)
    this.scene.add(this.lights.group, this.floor.group)
    this.film = new Film(renderer, (light) => this.tone(light))
    this.pipeline = new RenderPipeline(renderer)
    this.pipeline.outputColorTransform = false
    this.pipeline.outputNode = this.develop()
    this.pace = new Pace(options.quality ?? 'high')
    this.applyQuality()
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas.parentElement ?? canvas)
    this.resize()
    this.setScene(DEFAULT_SCENE)
    if (!options.manual) renderer.setAnimationLoop((now: number) => this.frame(now))
  }

  get camera(): PerspectiveCamera {
    return this.rig.camera
  }
  get backend(): 'webgpu' | 'webgl2' {
    return (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2'
  }
  get quality(): Quality {
    return this.pace.quality
  }
  /** Surroundings of the current light set, for materials that mirror them on their own terms. */
  get environment(): Texture | null {
    return this.lights.environment
  }
  /** Light from all around the avatar as nine coefficients x RGB. */
  get softLight(): Float32Array {
    return this.lights.soft
  }
  /** Brightness of the surroundings that eyes mirror. In the light of the photo they show what they mirrored there. */
  get eyeLight(): number {
    const set = this.lights.current
    return set.id === 'photo' ? 0 : set.ambient
  }

  // --- picture ---

  /** From light in the scene to what the screen can show of it, both times alpha. */
  private tone(drawn: Node<'vec4'>): Node<'vec4'> {
    const { u } = this
    const alpha = drawn.a.clamp(0, 1)
    const light = drawn.rgb.div(max(alpha, float(1e-4))).mul(u.exposure)
    return vec4(mix(filmCurve(light), light.clamp(0, 1), u.plain).mul(alpha), alpha)
  }

  /** The avatar in front of its backdrop, as colours of the screen. */
  private develop(): Node {
    const { u } = this
    const { a: alpha, rgb: toned } = this.film.picture
    const behind = this.backdrop.node.mul(float(1).sub(u.cut))
    const a = alpha.add(behind.a.mul(float(1).sub(alpha)))
    let color: Node<'vec3'> = toned.add(behind.rgb.mul(float(1).sub(alpha))).div(max(a, float(1e-4)))
    const p = screenUV.sub(0.5).mul(vec2(1, 1.1))
    color = color.mul(float(1).sub(smoothstep(0.1, 0.62, dot(p, p).mul(1.9)).mul(u.vignette).mul(0.75)))
    const coded = toScreen(max(color, vec3(0)))
    // grain is strongest in the mid tones, and a trace of it always hides banding in the backdrop
    const noise = fract(sin(dot(screenCoordinate.xy, vec2(12.9898, 78.233)).add(u.seed)).mul(43758.5453)).sub(0.5)
    const level = dot(coded, vec3(0.299, 0.587, 0.114))
    const grain = noise.mul(u.grain.mul(0.16).mul(level.mul(float(1).sub(level)).mul(3).add(0.25)).add(1.2 / 255))
    return vec4(coded.add(grain).clamp(0, 1).mul(a), a)
  }

  setScene(spec: SceneSpec, photoLight?: Float32Array): void {
    this.spec = spec
    if (photoLight) this.photoLight = photoLight
    this.touch()
    const { u } = this
    // the surroundings are only painted again when the light itself changes
    const key = `${spec.light} ${spec.turn.toFixed(3)} ${spec.light === 'photo' ? Array.from(this.photoLight ?? [], (v) => v.toFixed(3)).join() : ''}`
    if (key !== this.applied) {
      this.applied = key
      this.lights.set(spec.light, spec.turn, this.photoLight)
      for (const view of this.views) view.setEnvironment(this.environment, this.eyeLight, this.softLight)
    }
    const set = this.lights.current
    const measured = set.id === 'photo'
    this.backdrop.set(spec.backdrop, spec.depth, set.wall)
    u.plain.value = measured ? 1 : 0
    u.exposure.value = set.exposure * 2 ** spec.exposure
    u.grain.value = spec.grain
    u.vignette.value = spec.vignette
    this.floor.setLight(measured ? 0 : 0.42 * set.key.shadow, 0.82)
  }

  // --- avatars ---

  /** Something in the scene has changed that the stage cannot notice by itself, for example the hair has moved. */
  touch(): void {
    this.changes++
  }

  addView(view: AvatarView): void {
    this.touch()
    this.views.add(view)
    this.scene.add(view.root)
  }

  removeView(view: AvatarView): void {
    this.touch()
    this.views.delete(view)
    this.scene.remove(view.root)
  }

  show(shot: Shot, view: AvatarView, animate = true): void {
    this.rig.shot(shot, view.landmarks(), view.photoCamera, animate)
  }

  // --- loop ---

  /** Runs before every picture. Returns a function that ends it. */
  onFrame(callback: (dt: number, time: number) => void): () => void {
    this.callbacks.add(callback)
    return () => this.callbacks.delete(callback)
  }

  /** The browser took the graphics device away. The canvas cannot be used again: show a message and build a new stage. */
  onLost(callback: (reason: string) => void): () => void {
    this.lost.add(callback)
    return () => this.lost.delete(callback)
  }

  setQuality(q: Quality): void {
    this.pace.set(q)
    this.applyQuality()
  }

  private applyQuality(): void {
    this.lights.setQuality(this.pace.quality)
    this.resize()
  }

  private resize(): void {
    if (this.busy || this.disposed) return
    const box = this.canvas.parentElement ?? this.canvas
    const w = Math.max(1, Math.round(box.clientWidth))
    const h = Math.max(1, Math.round(box.clientHeight))
    this.setSize(w, h, Math.min(window.devicePixelRatio || 1, TIERS[this.pace.quality].pixelRatio) * this.pace.scale)
    this.canvas.style.width = '100%'
    this.canvas.style.height = '100%'
  }

  private setSize(w: number, h: number, ratio: number): void {
    this.width = w
    this.height = h
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(w, h, false)
    this.film.setSize(this.canvas.width, this.canvas.height)
    this.rig.setAspect(w / h)
    this.touch()
  }

  private frame(now: number): void {
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60
    if (this.last && !this.busy && this.pace.add(now - this.last)) this.applyQuality()
    this.last = now
    this.step(dt)
  }

  private step(dt: number): void {
    // a picture that is saved shows one moment
    if (this.held) return
    this.time += dt
    for (const callback of this.callbacks) callback(dt, this.time)
    for (const view of this.views) view.update(dt)
    this.rig.update(dt)
    this.expose(!this.moved())
    this.develops()
  }

  /** True when the scene or the camera is not as it was in the last picture. */
  private moved(): boolean {
    const { seen } = this
    const { camera } = this.rig
    camera.updateMatrixWorld()
    let moves = this.changes
    for (const view of this.views) moves += view.moves
    let same = moves === seen.moves
    seen.moves = moves
    ;[camera.matrixWorld, camera.projectionMatrix].forEach(({ elements }, m) => {
      for (let i = 0; i < 16; i++) {
        if (Math.abs(elements[i] - seen.camera[m * 16 + i]) > 1e-6) same = false
        seen.camera[m * 16 + i] = elements[i]
      }
    })
    return !same
  }

  /** Takes a picture of the scene. `still` averages it with those before. */
  private expose(still: boolean): void {
    const { camera, controls } = this.rig
    const { target } = controls
    camera.updateMatrixWorld()
    const distance = camera.position.distanceTo(target)
    const half = Math.tan((camera.fov * Math.PI) / 360) * distance
    // the shadow map covers what is in the picture, plus the floor in front of the feet
    const covered = this.lights.frame(target, Math.min(1.35, Math.max(0.16, half * Math.max(1, camera.aspect) * 1.12)), this.film.next(still))
    this.floor.setMap(target, this.lights.key.userData.towards as Vector3, covered)
    camera.getWorldDirection(this.forward)
    // where the floor ends: a line two and a half metres behind the avatar
    this.corner.set(this.forward.x, 0, this.forward.z).normalize().multiplyScalar(2.4)
    this.corner.y = 0
    const horizon = this.corner.project(camera)
    this.backdrop.follow(Math.min(3, Math.max(-1, 0.5 - horizon.y / 2)), camera.aspect, this.forward, 1)
    for (const view of this.views) this.floor.setCapsules(view.limbs())
    this.film.expose(this.scene, camera, still)
  }

  /** Shows the picture on the canvas. */
  private develops(): void {
    this.u.seed.value = this.spec.grain > 0 ? this.time % 10 : 0
    this.pipeline.render()
  }

  /** Draws one picture now. */
  renderOnce(dt = 0): void {
    this.turnFrame()
    this.step(dt)
  }

  /**
   * three.js draws shadows once per frame of its loop and reuses them until the next one. A picture made between two
   * frames has to say that it is a new one.
   */
  private turnFrame(): void {
    const { _nodes } = this.renderer as unknown as { _nodes: { nodeFrame: { update(): void } } }
    _nodes.nodeFrame.update()
  }

  // --- pictures and films ---

  /**
   * A picture at any size: the mean of many exposures. With `transparent` only the avatar is drawn, without floor and
   * backdrop. The bars around the stage are not in it, so the view moves to the middle.
   */
  async still({ width, height, transparent = false, exposures = EXPOSURES, patience = PATIENCE }: StillOptions): Promise<Blob> {
    if (this.busy) throw new Error('Another picture is being made. Try again in a moment.')
    const [w, h] = [this.width, this.height]
    this.busy = true
    const { floor, u, film, rig, canvas } = this
    const { camera } = rig
    const { zoom } = camera
    const shifted = camera.view?.enabled ?? false
    const frame = (aspect: number, plain: boolean) => {
      camera.zoom = plain ? 1 : zoom
      if (camera.view) camera.view.enabled = shifted && !plain
      rig.setAspect(aspect)
      floor.group.visible = !(plain && transparent)
      u.cut.value = plain && transparent ? 1 : 0
      this.lights.setQuality(plain ? 'high' : this.pace.quality)
    }
    try {
      await Promise.all(Array.from(this.views, (view) => view.shaded()))
      this.held = true
      // a hand on the stage would shift the camera between two exposures
      rig.controls.enabled = false
      frame(width / height, true)
      film.setSize(width, height)
      // the canvas shows its last picture meanwhile
      const until = performance.now() + patience
      for (let n = 0; n < exposures && (n < 1 || performance.now() < until); n++) {
        this.turnFrame()
        this.expose(true)
        // lets the browser breathe
        if (n % 4 === 3) await new Promise((resolve) => setTimeout(resolve))
        if (this.disposed) throw new Error('The stage is gone.')
      }
      const { seed } = u
      const before = seed.value
      // copied in the same task, so the enlarged canvas never reaches the screen
      this.renderer.setPixelRatio(1)
      this.renderer.setSize(width, height, false)
      this.develops()
      return await pictureBlob(canvas, width, height, () => {
        seed.value = before
        this.held = false
        frame(w / h, false)
        this.setSize(w, h, Math.min(window.devicePixelRatio || 1, TIERS[this.pace.quality].pixelRatio) * this.pace.scale)
        this.turnFrame()
        this.expose(false)
        this.develops()
      })
    } finally {
      rig.controls.enabled = true
      if (this.held && !this.disposed) {
        this.held = false
        frame(w / h, false)
      }
      this.busy = false
      this.resize()
    }
  }

  /** A film of what is on screen, as WebM (or MP4 where the browser records nothing else). */
  async record(options: RecordOptions, onProgress?: (share: number) => void): Promise<Blob> {
    if (this.busy) throw new Error('Another picture or film is being made. Try again in a moment.')
    // the size must not change while recording
    this.busy = true
    try {
      return await recordCanvas(this.canvas, options, onProgress)
    } finally {
      this.busy = false
      this.resize()
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.renderer.setAnimationLoop(null)
    this.observer.disconnect()
    for (const view of [...this.views]) view.dispose()
    this.rig.dispose()
    this.lights.dispose()
    this.floor.dispose()
    this.film.dispose()
    this.pipeline.dispose()
    this.assets.dispose()
    this.callbacks.clear()
    this.renderer.dispose()
  }
}
