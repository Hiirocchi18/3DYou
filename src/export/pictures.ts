/** From painted pixels to JPEG and PNG. Runs in the export worker. */
import type { ModelImage } from './model'

export interface PictureJob {
  name: string
  width: number
  height: number
  data: Uint8Array<ArrayBuffer>
  /** One byte per pixel: 0 where no surface was painted. Null when the whole picture counts. */
  covered: Uint8Array<ArrayBuffer> | null
  /** Keeps transparency, which only PNG can. */
  alpha: boolean
  /** Lossless even without transparency. */
  exact?: boolean
  quality?: number
}

/**
 * Fills the space between the islands of a texture with their colours, or seams would show as soon as a
 * program shrinks the picture. Averages over ever larger blocks reach across any gap and compress well.
 * The cover is filled as well: a cut-out garment would otherwise come apart along its seams.
 */
export function fillGaps(data: Uint8Array, covered: Uint8Array, width: number, height: number): void {
  const levels: { w: number; h: number; sum: Float32Array }[] = []
  let [w, h] = [Math.max(1, width >> 1), Math.max(1, height >> 1)]
  let sum = new Float32Array(w * h * 5)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!covered[i]) continue
      const o = (Math.min(h - 1, y >> 1) * w + Math.min(w - 1, x >> 1)) * 5
      for (let c = 0; c < 4; c++) sum[o + c] += data[i * 4 + c]
      sum[o + 4]++
    }
  levels.push({ w, h, sum })
  while (w > 1 || h > 1) {
    const from = levels[levels.length - 1]
    ;[w, h] = [Math.max(1, w >> 1), Math.max(1, h >> 1)]
    sum = new Float32Array(w * h * 5)
    for (let y = 0; y < from.h; y++)
      for (let x = 0; x < from.w; x++) {
        const i = (y * from.w + x) * 5
        const n = from.sum[i + 4]
        if (!n) continue
        const o = (Math.min(h - 1, y >> 1) * w + Math.min(w - 1, x >> 1)) * 5
        // every block counts once, however many pixels it has
        for (let c = 0; c < 4; c++) sum[o + c] += from.sum[i + c] / n
        sum[o + 4]++
      }
    levels.push({ w, h, sum })
  }
  for (const level of levels) for (let i = 0; i < level.sum.length; i += 5) if (level.sum[i + 4]) for (let c = 0; c < 4; c++) level.sum[i + c] /= level.sum[i + 4]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (covered[i]) continue
      for (let k = 0; k < levels.length; k++) {
        const { w: lw, h: lh, sum: s } = levels[k]
        const o = (Math.min(lh - 1, y >> (k + 1)) * lw + Math.min(lw - 1, x >> (k + 1))) * 5
        if (!s[o + 4]) continue
        for (let c = 0; c < 4; c++) data[i * 4 + c] = s[o + c]
        break
      }
    }
}

export async function encodePicture(job: PictureJob): Promise<ModelImage> {
  const { name, width, height, data, covered, alpha, exact, quality = 0.92 } = job
  if (covered) fillGaps(data, covered, width, height)
  if (!alpha) for (let i = 3; i < data.length; i += 4) data[i] = 255
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { alpha: true })
  if (!context) throw new Error('There is not enough memory for textures of this size. Choose smaller ones.')
  const pixels = new ImageData(new Uint8ClampedArray(data.buffer), width, height)
  // a canvas forgets the colour of transparent pixels, which would leave dark rims: one step of cover keeps it
  if (alpha) for (let i = 3; i < pixels.data.length; i += 4) if (pixels.data[i] < 6) pixels.data[i] = 6
  context.putImageData(pixels, 0, 0)
  const mime = alpha || exact ? 'image/png' : 'image/jpeg'
  const blob = await canvas.convertToBlob({ type: mime, quality })
  canvas.width = canvas.height = 1
  return { name, mime, width, height, bytes: new Uint8Array(await blob.arrayBuffer()) }
}
