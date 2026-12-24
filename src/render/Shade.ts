import { BufferAttribute, DynamicDrawUsage, type BufferGeometry, type Node } from 'three/webgpu'
import { attribute, mix, uniform } from 'three/tsl'
import type { GarmentPart, Strands } from '@/avatar/types'
import { SKIN_VERTS, type BodyModel } from '@/body/BodyModel'
import { applyStencil, skinPositions, triangulate } from '@/core/mesh'
import { connect, transfer, type Client } from '@/core/rpc'
import { isClear } from '@/wardrobe/glass'
import type { BodySurface } from './BodySurface'
import type { Tresses } from './reach'
import type { ShadeHandlers } from './shadeHandlers'

/** Seconds in which one answer fades into the next, that a change has to be over, and between answers during movement. */
const FADE = 0.35
const PAUSE = 0.2
const BREATH = 0.25
/** Milliseconds that a picture waits for its shade at most. */
const PATIENCE = 8000
/** Metres that some part of the avatar has moved before the shade is worked out again. */
const FAR = 0.025
/** Speed below which the avatar stands still, in metres per second. */
const STILL = 0.06
/** Skin vertices that are watched. */
const PROBES = 40
/** Turn of the whole avatar in its light that asks for a new answer, in radians. */
const TURNED = 0.12
/** Light of the same strength from all sides: nine coefficients x RGB. */
const EVEN = Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? 1 : 0))
/** Points of the hair that are looked at. More of them change nothing in pictures of this size. */
const STRANDS = 160000

let shared: Client<ShadeHandlers> | null | undefined
const client = () => {
  if (shared === undefined) shared = typeof Worker === 'undefined' ? null : connect<ShadeHandlers>(new Worker(new URL('./shade.worker.ts', import.meta.url), { type: 'module' }))
  return shared
}
let count = 0

/**
 * The share of the light around it that gets to each place of an avatar, for whatever it wears and however it stands.
 * A worker looks at the avatar from many sides whenever something has changed; until it answers, the last answer stays.
 */
export class Shade {
  /** The share at a vertex, for materials. Their geometry needs the attribute that `attach` adds. */
  readonly node: Node<'float'>
  private readonly fade = uniform(1)
  private readonly id = ++count
  private readonly call = client()
  private readonly probes: { rest: Float32Array; bones: Uint16Array; weights: Float32Array; now: Float32Array; before: Float32Array; asked: Float32Array }
  private clothes: { part: GarmentPart; geometry: BufferGeometry }[] = []
  private strands: () => Strands | null = () => null
  private light: Float32Array = EVEN
  private turn = 0
  private turned = 0
  /** What the worker has not heard of yet. */
  private readonly news = { body: true, parts: true, strands: true }
  /** Something other than the pose has changed, and seconds since then. */
  private stale = true
  private since = 0
  /** Seconds since the avatar last moved, and since the last answer. */
  private calm = 0
  private rested = 0
  private rough = false
  private busy: Promise<void> | null = null
  private disposed = false

  constructor(
    private readonly body: BodyModel,
    private readonly surface: BodySurface,
    private readonly skin: BufferGeometry,
    private readonly matrices: () => Float32Array,
  ) {
    const both = attribute<'vec2'>('reach', 'vec2')
    this.node = mix(both.x, both.y, this.fade)
    this.attach(skin)
    const list = Uint32Array.from({ length: PROBES }, (_, i) => Math.floor(((i + 0.5) * SKIN_VERTS) / PROBES))
    const pick = <T extends Uint16Array | Float32Array>(from: ArrayLike<number>, out: T): T => {
      list.forEach((v, i) => { for (let k = 0; k < 4; k++) out[i * 4 + k] = from[v * 4 + k] })
      return out
    }
    this.probes = { rest: new Float32Array(PROBES * 3), bones: pick(body.skinBones, new Uint16Array(PROBES * 4)), weights: pick(body.skinWeights, new Float32Array(PROBES * 4)), now: new Float32Array(PROBES * 3), before: new Float32Array(PROBES * 3), asked: new Float32Array(PROBES * 3) }
  }

  /** Gives a geometry the attribute that the materials read. All light gets everywhere until it is known better. */
  attach(geometry: BufferGeometry): void {
    geometry.setAttribute('reach', new BufferAttribute(new Float32Array(geometry.attributes.position.count * 2).fill(1), 2).setUsage(DynamicDrawUsage))
  }

  /** The shape of the body has changed. */
  setBody(): void {
    const { rest } = this.probes
    for (let i = 0; i < PROBES; i++) for (let c = 0; c < 3; c++) rest[i * 3 + c] = this.surface.rest[Math.floor(((i + 0.5) * SKIN_VERTS) / PROBES) * 3 + c]
    this.mark()
  }

  wear(clothes: { part: GarmentPart; geometry: BufferGeometry }[]): void {
    this.clothes = clothes
    this.news.parts = true
    this.mark()
  }

  /** The hair has changed. `strands` returns it as it is at rest, whenever it is needed. */
  comb(strands = this.strands): void {
    this.strands = strands
    this.news.strands = true
    this.mark()
  }

  /** The light around the avatar as nine coefficients x RGB. */
  setLight(light: Float32Array): void {
    this.light = light
    this.mark()
  }

  private mark(): void {
    this.stale = true
    this.since = 0
  }

  /**
   * Once per picture, after the avatar has moved. `turn` is its own turn in the light. `eager` also follows movement while it
   * goes on. True while one answer fades into the next.
   */
  update(dt: number, turn: number, eager: boolean): boolean {
    const fading = this.fade.value < 1
    this.fade.value = Math.min(1, this.fade.value + dt / FADE)
    this.turn = turn
    if (this.call) this.watch(dt, turn, eager)
    return fading
  }

  /** Asks for a new answer when the last one no longer fits. */
  private watch(dt: number, turn: number, eager: boolean): void {
    this.since += dt
    this.rested += dt
    const { probes } = this
    skinPositions(probes.rest, probes.bones, probes.weights, this.matrices(), probes.now)
    this.calm = farthest(probes.now, probes.before) > STILL * Math.max(dt, 1 / 120) ? 0 : this.calm + dt
    probes.before.set(probes.now)
    if (this.busy) return
    const still = this.calm >= BREATH
    const moved = farthest(probes.now, probes.asked) > FAR || Math.abs(turn - this.turned) > TURNED
    if (this.stale ? this.since >= PAUSE : still && (moved || this.rough)) void this.ask(false)
    else if (eager && moved && this.rested >= BREATH) void this.ask(true)
  }

  /** Resolves when the shade fits what the avatar wears and how it stands, without any fading. */
  async settled(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([this.finish(), new Promise((resolve) => (timer = setTimeout(resolve, PATIENCE)))])
    clearTimeout(timer)
  }

  private async finish(): Promise<void> {
    if (!this.call) return
    await this.busy
    const { probes } = this
    skinPositions(probes.rest, probes.bones, probes.weights, this.matrices(), probes.now)
    if (this.stale || this.rough || this.turn !== this.turned || farthest(probes.now, probes.asked) > 0.002) await this.ask(false)
    this.fade.value = 1
  }

  private ask(quick: boolean): Promise<void> {
    this.busy = this.work(quick)
      .catch((error: unknown) => console.warn('The shade could not be worked out', error))
      .finally(() => {
        this.busy = null
        this.rested = 0
      })
    return this.busy
  }

  private async work(quick: boolean): Promise<void> {
    const { body, news, clothes, id: avatar, probes } = this
    const call = this.call!
    this.stale = false
    this.rough = quick
    probes.asked.set(probes.now)
    const { turn } = this
    this.turned = turn
    if (news.body || news.parts || news.strands) {
      const strands = news.strands ? thinned(this.strands()) : undefined
      const wear = call('wear', {
        avatar,
        ...(news.body && { body: { bones: body.skinBones.slice(0, SKIN_VERTS * 4), weights: body.skinWeights.slice(0, SKIN_VERTS * 4), indices: triangulate(body.quads) } }),
        ...(news.parts && { parts: clothes.map(({ part }) => ({ positions: part.mesh.positions, bones: part.mesh.bones, weights: part.mesh.weights, indices: part.mesh.indices, clear: isClear(part) })) }),
        ...(strands !== undefined && { strands }),
      })
      news.body = news.parts = news.strands = false
      await wear
    }
    const rest = this.surface.live.slice(0, SKIN_VERTS * 3)
    const matrices = this.matrices().slice()
    const { skin, parts } = await call('reach', transfer({ avatar, rest, matrices, light: this.light, turn, quick }, [rest.buffer, matrices.buffer]))
    if (this.disposed) return
    const { pointOf, surface } = this.surface.topology
    const smooth = applyStencil(surface.stencil, skin, 1)
    const share = this.fade.value
    this.blend(this.skin, (i) => smooth[pointOf[i]], share)
    // clothes that were put on meanwhile get theirs with the next answer
    if (clothes === this.clothes) clothes.forEach(({ geometry }, k) => this.blend(geometry, (i) => parts[k][i], share))
    this.fade.value = 0
  }

  /** What is on screen now becomes the old value of each vertex. */
  private blend(geometry: BufferGeometry, value: (vertex: number) => number, share: number): void {
    const { reach } = geometry.attributes as Record<string, BufferAttribute>
    const { array } = reach
    for (let i = 0; i < reach.count; i++) {
      array[i * 2] += (array[i * 2 + 1] - array[i * 2]) * share
      array[i * 2 + 1] = value(i)
    }
    reach.needsUpdate = true
  }

  dispose(): void {
    this.disposed = true
    this.call?.('forget', { avatar: this.id }).catch(() => undefined)
  }
}

/** Some points spread evenly over all strands, and the shade that each of them throws. */
function thinned(strands: Strands | null): Tresses | null {
  if (!strands?.count) return null
  const { positions, radii, points: per } = strands
  let area = 0
  for (let s = 0; s < strands.count; s++)
    for (let i = 1; i < per; i++) {
      const at = (s * per + i) * 3
      area += 2 * radii[s] * Math.hypot(positions[at] - positions[at - 3], positions[at + 1] - positions[at - 2], positions[at + 2] - positions[at - 1])
    }
  const total = positions.length / 3
  const count = Math.min(total, STRANDS)
  const points = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const from = Math.floor((i * total) / count) * 3
    points[i * 3] = positions[from]
    points[i * 3 + 1] = positions[from + 1]
    points[i * 3 + 2] = positions[from + 2]
  }
  return { points, area: area / count }
}

function farthest(a: Float32Array, b: Float32Array): number {
  let most = 0
  for (let i = 0; i < a.length; i += 3) most = Math.max(most, (a[i] - b[i]) ** 2 + (a[i + 1] - b[i + 1]) ** 2 + (a[i + 2] - b[i + 2]) ** 2)
  return Math.sqrt(most)
}
