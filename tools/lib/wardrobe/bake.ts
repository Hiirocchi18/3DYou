/** Prepares the pictures of a garment: crop, neutral folds instead of painted colours, one combined relief map. */
import type { Pixels } from '../browser'
import type { Paint } from './pieces'

interface Job {
  color: Pixels | null
  normal: Pixels | null
  shade: Pixels | null
  quads: number[]
  /** Within the crop, bottom left origin. */
  uvs: number[]
  part: number[]
  paints: Paint[]
  crop: { lo: number[]; hi: number[] }
  size: number
  /** Take the shadow of the garment that lay on top out of the shading. */
  bared?: boolean
}

const linear = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))
const encode = (x: number) => Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)))

/** Averages the source pixels below each target pixel. */
function resample(image: Pixels, crop: Job['crop'], w: number, h: number): Float32Array {
  const out = new Float32Array(w * h * 3)
  const [x0, x1] = [crop.lo[0] * image.width, crop.hi[0] * image.width]
  const [y0, y1] = [(1 - crop.hi[1]) * image.height, (1 - crop.lo[1]) * image.height]
  const n = 3
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const sx = Math.min(image.width - 1, Math.floor(x0 + ((x + (i + 0.5) / n) / w) * (x1 - x0)))
          const sy = Math.min(image.height - 1, Math.floor(y0 + ((y + (j + 0.5) / n) / h) * (y1 - y0)))
          for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] += image.data[(sy * image.width + sx) * 4 + c] / (n * n)
        }
  return out
}

/** Part number per pixel, 255 outside, grown by a few pixels against seams. */
function owners(job: Job, w: number, h: number): Uint8Array {
  let map = new Uint8Array(w * h).fill(255)
  const at = (corner: number) => [job.uvs[job.quads[corner] * 2] * w, (1 - job.uvs[job.quads[corner] * 2 + 1]) * h]
  for (let f = 0; f < job.part.length; f++)
    for (const [i, j, k] of [[0, 1, 2], [0, 2, 3]]) {
      const [a, b, c] = [at(f * 4 + i), at(f * 4 + j), at(f * 4 + k)]
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
      if (Math.abs(area) < 1e-9) continue
      for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y <= Math.min(h - 1, Math.max(a[1], b[1], c[1])); y++)
        for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x <= Math.min(w - 1, Math.max(a[0], b[0], c[0])); x++) {
          const [px, py] = [x + 0.5, y + 0.5]
          const u = ((px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1])) / area
          const v = ((b[0] - a[0]) * (py - a[1]) - (px - a[0]) * (b[1] - a[1])) / area
          if (u >= -0.02 && v >= -0.02 && u + v <= 1.02) map[y * w + x] = job.part[f]
        }
    }
  for (let round = 0; round < 4; round++) {
    const next = map.slice()
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x
        if (map[i] === 255) next[i] = Math.min(map[i - 1], map[i + 1], map[i - w], map[i + w])
      }
    map = next
  }
  return map
}

/** Keeps creases and seams of a shading and drops broad shadows, which belong to clothes no longer worn. */
function creases(shade: Float32Array, owner: Uint8Array, w: number, h: number): void {
  const reach = Math.round(Math.max(w, h) * 0.012)
  const near = (values: Float32Array, step: number, length: number, i: number, at: number) => {
    let [sum, count] = [0, 0]
    for (let d = -Math.min(reach, at); d <= Math.min(reach, length - 1 - at); d++) {
      const j = i + d * step
      if (owner[j] === 255) continue
      sum += values[j]
      count++
    }
    return count ? sum / count : 255
  }
  let broad = Float32Array.from({ length: w * h }, (_, i) => shade[i * 3 + 1])
  for (let round = 0; round < 2; round++) {
    broad = broad.map((_, i) => near(broad, 1, w, i, i % w))
    broad = broad.map((_, i) => near(broad, w, h, i, Math.floor(i / w)))
  }
  for (let i = 0; i < w * h; i++) shade[i * 3 + 1] = 255 * (0.55 + 0.45 * Math.min(1, (shade[i * 3 + 1] + 12) / (broad[i] + 12)))
}

/** Cloth that lay below another piece was left black by its painter. It gets the tone of the rest. */
const lit = (x: number) => {
  const t = Math.min(1, Math.max(0, (x - 0.05) / 0.12))
  return 0.9 + (x - 0.9) * t * t * (3 - 2 * t)
}

export function bake(job: Job): { color: Pixels | null; relief: Pixels | null } {
  const source = job.color ?? job.normal
  if (!source) return { color: null, relief: null }
  const [sw, sh] = [(job.crop.hi[0] - job.crop.lo[0]) * source.width, (job.crop.hi[1] - job.crop.lo[1]) * source.height]
  const scale = Math.min(1, job.size / Math.max(sw, sh))
  const [w, h] = [Math.max(8, Math.round(sw * scale)), Math.max(8, Math.round(sh * scale))]
  const owner = owners(job, w, h)

  let color: Pixels | null = null
  if (job.color && job.paints.some((p) => p !== 'relief')) {
    const seen = resample(job.color, job.crop, w, h)
    const light = (i: number) => 0.2126 * linear[Math.round(seen[i * 3])] + 0.7152 * linear[Math.round(seen[i * 3 + 1])] + 0.0722 * linear[Math.round(seen[i * 3 + 2])]
    // the bright cloth of each part becomes white, so that a dye shows in its true colour there
    const bright = job.paints.map((_, part) => {
      const values: number[] = []
      for (let i = part % 7; i < w * h; i += 7) if (owner[i] === part) values.push(light(i))
      values.sort((a, b) => a - b)
      return Math.max(0.002, values[Math.floor(values.length * 0.82)] ?? 1)
    })
    color = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
    for (let i = 0; i < w * h; i++) {
      const part = owner[i]
      const paint = part === 255 ? 'relief' : job.paints[part]
      const o = i * 4
      color.data[o + 3] = 255
      if (paint === 'photo') for (let c = 0; c < 3; c++) color.data[o + c] = seen[i * 3 + c]
      else color.data.fill(paint === 'dye' ? encode(lit(light(i) / bright[part]) * 0.86) : 255, o, o + 3)
    }
  }

  let relief: Pixels | null = null
  if (job.normal || job.shade) {
    const slope = job.normal ? resample(job.normal, job.crop, w, h) : null
    const shade = job.shade ? resample(job.shade, job.crop, w, h) : null
    if (shade && job.bared) creases(shade, owner, w, h)
    relief = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
    for (let i = 0; i < w * h; i++) relief.data.set([slope ? slope[i * 3] : 128, slope ? slope[i * 3 + 1] : 128, shade ? shade[i * 3 + 1] : 255, 255], i * 4)
  }
  return { color, relief }
}
