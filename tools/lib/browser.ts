/**
 * Image coding for asset scripts. Node has no image codec, so the scripts borrow the canvas of a headless
 * Chromium started through Playwright (`npm i -g playwright`, not a dependency of the app).
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

export interface Pixels {
  width: number
  height: number
  /** RGBA, top row first. */
  data: Uint8ClampedArray
}

interface PageLike {
  evaluate<A, R>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>
}
interface PlaywrightLike {
  chromium: { launch(): Promise<{ newPage(): Promise<PageLike>; close(): Promise<void> }> }
}

export class ImageCoder {
  private constructor(
    private readonly page: PageLike,
    readonly close: () => Promise<void>,
  ) {}

  static async open(): Promise<ImageCoder> {
    const { chromium } = createRequire(import.meta.url)('playwright') as PlaywrightLike
    const browser = await chromium.launch()
    return new ImageCoder(await browser.newPage(), () => browser.close())
  }

  /** Reads PNG, JPEG or WebP, resized when a size is given. */
  async read(path: string, size?: number): Promise<Pixels> {
    const out = await this.page.evaluate(
      async ({ base64, size }) => {
        const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob()
        const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...(size ? { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' as const } : {}) })
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const context = canvas.getContext('2d')!
        context.drawImage(bitmap, 0, 0)
        const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height)
        let text = ''
        for (let i = 0; i < data.length; i += 32768) text += String.fromCharCode(...data.subarray(i, i + 32768))
        return { width: bitmap.width, height: bitmap.height, base64: btoa(text) }
      },
      { base64: readFileSync(path).toString('base64'), size },
    )
    return { width: out.width, height: out.height, data: new Uint8ClampedArray(Buffer.from(out.base64, 'base64')) }
  }

  /** Alpha must be 255 everywhere, because a canvas stores colour multiplied by alpha. */
  async webp(image: Pixels, quality: number): Promise<Buffer> {
    const base64 = await this.page.evaluate(
      async ({ base64, width, height, quality }) => {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
        const canvas = new OffscreenCanvas(width, height)
        canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(bytes.buffer), width, height), 0, 0)
        const blob = await canvas.convertToBlob({ type: 'image/webp', quality })
        const out = new Uint8Array(await blob.arrayBuffer())
        let text = ''
        for (let i = 0; i < out.length; i += 32768) text += String.fromCharCode(...out.subarray(i, i + 32768))
        return btoa(text)
      },
      { base64: Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength).toString('base64'), width: image.width, height: image.height, quality },
    )
    return Buffer.from(base64, 'base64')
  }
}
