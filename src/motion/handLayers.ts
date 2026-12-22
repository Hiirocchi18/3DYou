/** Hand animations played on top of a body clip, one layer per hand, with fades in, out and from one to the next. */
import type { Pose, Side } from '@/body/skeleton'
import { ease, type Quat } from '@/core/vec'
import type { Figure } from './figure'
import { blendInto, copy4, mulInto } from './fk'
import { fitHandClip, HAND_BONES, HAND_CLIPS, handSignature, loadHands, sameHand, sampleHand, type HandClip } from './hands'

const SIDE_LIST: Side[] = ['l', 'r']
const IDENTITY: Quat = [0, 0, 0, 1]
const quats = () => Array.from({ length: 16 }, (): Quat => [0, 0, 0, 1])

interface HandLayer {
  id: string | null
  clip: HandClip | null
  time: number
  /** Share of the hand clip against the body clip, moving towards `goal` at `rate` per second. */
  weight: number
  goal: number
  rate: number
  /** The rotations shown now, and those a change of clip started from. */
  now: Quat[]
  from: Quat[]
  swap: number
  /** Counts requests, so that a slow download cannot undo a later choice. */
  asked: number
}
const newLayer = (): HandLayer => ({ id: null, clip: null, time: 0, weight: 0, goal: 0, rate: 4, now: quats(), from: quats(), swap: 1, asked: 0 })

export class HandLayers {
  private readonly layers: Record<Side, HandLayer> = { l: newLayer(), r: newLayer() }
  /** Fitting takes a noticeable part of a tenth of a second, so each result is kept until the hands change. */
  private readonly fitted = new Map<string, HandClip>()
  private shape: number[] = []
  private readonly wrist: Quat = [0, 0, 0, 1]
  private readonly sampled = quats()

  async play(figure: Figure, side: Side, id: string | null, fade: number, playing: boolean): Promise<void> {
    const layer = this.layers[side]
    const asked = ++layer.asked
    layer.rate = 1 / Math.max(fade, 1e-3)
    if (id === null) {
      layer.id = null
      layer.goal = 0
      return
    }
    const info = HAND_CLIPS.find((c) => c.id === id)
    if (!info) throw new Error(`There is no hand movement called "${id}"`)
    const clip = await this.fit(figure, side, id)
    if (asked !== layer.asked) return
    layer.now.forEach((q, i) => copy4(q, layer.from[i]))
    layer.swap = layer.weight > 0.01 && layer.clip ? 0 : 1
    layer.id = id
    layer.clip = clip
    layer.goal = 1
    // a still picture shows the gesture itself, not the relaxed hand it starts from
    layer.time = playing ? 0 : info.poster
    if (fade <= 0) layer.weight = layer.swap = 1
  }

  private async fit(figure: Figure, side: Side, id: string): Promise<HandClip> {
    const key = `${id}_${side}`
    const known = this.fitted.get(key)
    if (known) return known
    const { shape } = this
    const clip = fitHandClip(await loadHands(), figure, side, id)
    if (shape === this.shape) this.fitted.set(key, clip)
    return clip
  }

  /** The body has been measured again. Hands of other proportions need their clips fitted anew. */
  refit(figure: Figure): void {
    const shape = handSignature(figure)
    if (sameHand(this.shape, shape)) return
    this.shape = shape
    this.fitted.clear()
    for (const side of SIDE_LIST) {
      const { id, asked } = this.layers[side]
      if (!id) continue
      // without the new fit the old one stays, which is close
      this.fit(figure, side, id).then((clip) => {
        if (asked === this.layers[side].asked && shape === this.shape) this.layers[side].clip = clip
      }, () => undefined)
    }
  }

  seek(side: Side, seconds: number): void {
    this.layers[side].time = seconds
  }

  finish(): void {
    for (const side of SIDE_LIST) {
      this.layers[side].weight = this.layers[side].goal
      this.layers[side].swap = 1
    }
  }

  /** Lays the hands over a pose. Fades run on `dt`, the clips on `clock`. */
  apply(pose: Pose, dt: number, clock: number): void {
    for (const side of SIDE_LIST) {
      const layer = this.layers[side]
      if (!layer.clip) continue
      const rest = layer.goal - layer.weight
      layer.weight += Math.sign(rest) * Math.min(Math.abs(rest), dt * layer.rate)
      if (layer.weight <= 0) {
        if (layer.goal === 0) layer.clip = null
        continue
      }
      layer.time += clock
      sampleHand(layer.clip, layer.time, this.sampled)
      layer.swap = Math.min(1, layer.swap + dt * layer.rate)
      const w = ease(layer.weight)
      const bones = HAND_BONES[side]
      for (let j = 0; j < 16; j++) {
        if (layer.swap < 1) blendInto(layer.from[j], this.sampled[j], ease(layer.swap), layer.now[j])
        else copy4(this.sampled[j], layer.now[j])
        const q = pose.q[bones[j]]
        if (j) blendInto(q, layer.now[j], w, q)
        else {
          blendInto(IDENTITY, layer.now[0], w, this.wrist)
          mulInto(q, this.wrist, q)
        }
      }
    }
  }
}
