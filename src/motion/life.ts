/**
 * The small movements that make a figure look alive: breathing, shifting weight, blinking, and eyes that
 * jump from point to point and lead the head. All of it runs on its own clock and a seeded random
 * generator, so the same seed gives the same frames.
 */
import { ease } from '@/core/vec'

/** Small seeded generator (mulberry32). */
export const randomFrom = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Slow drift between about -1 and 1 that never visibly repeats. */
export const drift = (t: number, seed: number): number =>
  (Math.sin(t * 0.53 + seed * 1.7) + Math.sin(t * 0.83 + seed * 2.9 + 1) * 0.7 + Math.sin(t * 1.37 + seed * 4.1 + 2) * 0.4) / 2.1

/** One breath as 0 (out) to 1 (in): in a little faster than out, then a short rest. */
export function breath(phase: number): number {
  const x = phase - Math.floor(phase)
  return x < 0.4 ? ease(x / 0.4) : x < 0.88 ? 1 - ease((x - 0.4) / 0.48) : 0
}

const DOWN = 0.075
const SHUT = 0.035
const UP = 0.17

export class Blinker {
  private wait: number
  /** Seconds since the lids started to move, or -1. */
  private at = -1
  private again = false

  constructor(private readonly random: () => number) {
    this.wait = 1 + random() * 2.5
  }

  /** Lets a blink happen soon, for example during a large change of gaze. */
  hint(): void {
    if (this.at < 0 && this.wait > 0.6 && this.random() < 0.5) this.wait = 0
  }

  /** How far the lids are closed, 0 to 1. */
  update(dt: number): number {
    if (this.at < 0) {
      this.wait -= dt
      if (this.wait > 0) return 0
      this.at = 0
      this.again = !this.again && this.random() < 0.14
    } else this.at += dt
    const t = this.at
    if (t < DOWN) return ease(t / DOWN)
    if (t < DOWN + SHUT) return 1
    if (t < DOWN + SHUT + UP) return 1 - ease((t - DOWN - SHUT) / UP)
    this.at = -1
    // most pauses last two to five seconds, a few are much longer
    this.wait = this.again ? 0.09 : 1.4 + 3.4 * this.random() + 5 * this.random() ** 4
    return 0
  }
}

/** Eye turn on top of the direction to the target: fixations with quick jumps between them. */
export class Saccades {
  yaw = 0
  pitch = 0
  private toYaw = 0
  private toPitch = 0
  private wait = 0.6

  constructor(private readonly random: () => number) {}

  /** @param range 1 while looking at someone, larger while the eyes wander */
  update(dt: number, range: number): void {
    this.wait -= dt
    if (this.wait <= 0) {
      // people look from eye to eye and to the mouth of a person in front of them
      this.toYaw = (this.random() - 0.5) * 0.075 * range
      this.toPitch = (this.random() - 0.55) * 0.05 * range
      this.wait = 0.35 + 1.9 * this.random() ** 1.6
    }
    const k = 1 - Math.exp(-dt / 0.014)
    this.yaw += (this.toYaw - this.yaw) * k
    this.pitch += (this.toPitch - this.pitch) * k
  }
}

/** A value that follows a target without overshoot, stable for any time step. */
export class Follower {
  value = 0
  private speed = 0

  constructor(private readonly seconds: number) {}

  update(target: number, dt: number): number {
    const w = 2 / this.seconds
    const x = w * dt
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
    const change = this.value - target
    const temp = (this.speed + w * change) * dt
    this.speed = (this.speed - w * temp) * decay
    this.value = target + (change + temp) * decay
    return this.value
  }

  jump(value: number): void {
    this.value = value
    this.speed = 0
  }
}

/** Leaves small angles alone, takes a growing share of larger ones and stops at a limit. */
export function share(angle: number, free: number, part: number, limit: number): number {
  const a = Math.max(0, Math.abs(angle) - free) * part
  return Math.sign(angle) * limit * Math.tanh(a / limit)
}
