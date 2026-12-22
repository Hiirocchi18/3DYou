export type Quality = 'low' | 'medium' | 'high'

export const TIERS: Record<Quality, { pixelRatio: number }> = {
  low: { pixelRatio: 1 },
  medium: { pixelRatio: 1.5 },
  high: { pixelRatio: 2 },
}

const ORDER: Quality[] = ['low', 'medium', 'high']
/** Pictures looked at before anything changes, and those skipped after a change while shaders compile. */
const WINDOW = 45
const REST = 30
/** The same for very slow devices, in milliseconds: nobody should wait 45 pictures at two per second. */
const WINDOW_MS = 2500
const REST_MS = 2000
/** A gap this long is a hidden tab or a dialog, unless the next one is as long. */
const PAUSE_MS = 600

/**
 * Keeps movement smooth on slow devices: first draws fewer pixels, then lowers the tier. It goes back up
 * once, slowly, so that a device at the limit does not switch to and fro.
 */
export class Pace {
  scale = 1
  quality: Quality
  private limit: Quality
  private readonly times: number[] = []
  private skip = 90
  private skipMs = 3000
  private sum = 0
  private paused = false
  private falls = 0

  constructor(quality: Quality) {
    this.quality = this.limit = quality
  }

  set(quality: Quality): void {
    this.quality = this.limit = quality
    this.scale = 1
    this.falls = 0
    this.rest()
  }

  private rest(): void {
    this.clear()
    this.skip = REST
    this.skipMs = REST_MS
  }

  private clear(): void {
    this.times.length = 0
    this.sum = 0
  }

  /** Takes the time since the last picture in milliseconds. True when size or tier changed. */
  add(ms: number): boolean {
    const pause = ms > PAUSE_MS && !this.paused
    this.paused = ms > PAUSE_MS
    if (pause) return false
    if (this.skip > 0 && this.skipMs > 0) {
      this.skip--
      this.skipMs -= ms
      return false
    }
    this.skip = 0
    this.times.push(ms)
    this.sum += ms
    const count = this.times.length
    if (count < WINDOW && !(count >= 4 && this.sum > WINDOW_MS)) return false
    const middle = [...this.times].sort((a, b) => a - b)[count >> 1]
    this.clear()
    if (middle > 24) {
      const step = Math.max(0.7, Math.sqrt(18 / middle))
      if (this.scale > 0.62) this.scale = Math.max(0.6, this.scale * step)
      else if (this.quality !== 'low') {
        this.quality = ORDER[ORDER.indexOf(this.quality) - 1]
        this.scale = 0.85
      } else return false
      this.falls++
      this.rest()
      return true
    }
    if (middle < 13 && this.falls < 2 && (this.scale < 1 || this.quality !== this.limit)) {
      if (this.scale < 1) this.scale = Math.min(1, this.scale * 1.15)
      else this.quality = ORDER[ORDER.indexOf(this.quality) + 1]
      this.rest()
      return true
    }
    return false
  }
}
