import type { Scan, Strands } from '@/avatar/types'
import type { SuitLayout } from '@/bake/clothes'
import { BodyModel } from '@/body/BodyModel'
import type { Rgba } from '@/core/image'
import { assetUrl, loadPack } from '@/core/load'
import { serve, transfer, type CallContext } from '@/core/rpc'
import type { Reading } from '@/photo/types'
import type { ScanAnswers } from '.'
import { ScanBuilder, type BuildAssets } from './build'
import type { Tape } from './marks'

/** Pixels of a picture file. */
async function pixelsOf(url: string): Promise<Rgba> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not load ${url.split('/').pop()} (${response.status})`)
  const bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  g.drawImage(bitmap, 0, 0)
  bitmap.close()
  return g.getImageData(0, 0, canvas.width, canvas.height)
}

async function loadAssets(): Promise<BuildAssets> {
  const [model, suit, skins] = await Promise.all([
    BodyModel.load(),
    loadPack<{ pieces: string[] }>('assets/suit.pack'),
    fetch(assetUrl('assets/skins/skins.json')).then((r) => {
      if (!r.ok) throw new Error(`Could not load skins.json (${r.status})`)
      return r.json() as Promise<BuildAssets['skins']>
    }),
  ])
  const layout: SuitLayout = { uv: suit.arrays.suitUv as Float32Array, corners: suit.arrays.suitCorners as Uint32Array }
  return { model, suit: { pieces: suit.arrays.suitPiece as Uint8Array, layout }, skins, loadSkin: (file) => pixelsOf(assetUrl(file)) }
}

const buffersOf = (s: Strands | null) => (s ? [s.positions, s.colors, s.radii, s.roots] : [])

/** Everything large in a scan, once each. */
function buffers(scan: Scan): ArrayBuffer[] {
  const maps = [scan.body, ...scan.garments.map((g) => g.maps)]
  const arrays = [
    scan.photo.data, scan.residual, ...buffersOf(scan.hair), ...buffersOf(scan.beard),
    ...maps.flatMap((m) => [m.color, m.normal, m.extra, m.light].flatMap((image) => (image ? [image.data] : []))),
    ...scan.garments.flatMap((g) => [g.bindIds, g.bindWeights, g.offsets, g.uvs, g.indices, g.bones, g.weights]),
  ]
  return [...new Set(arrays.map((a) => a.buffer as ArrayBuffer))]
}

let builder: ScanBuilder | null = null
let current: CallContext | null = null
const step = async <T>(context: CallContext, work: (b: ScanBuilder) => T): Promise<T> => {
  if (!builder) throw new Error('The scan was not started.')
  current = context
  // lets a cancel request in before a long calculation starts
  await new Promise((resolve) => setTimeout(resolve))
  context.check()
  return work(builder)
}

const handlers = {
  start: async ({ reading, answers }: { reading: Reading; answers: ScanAnswers }) => {
    const assets = await loadAssets()
    builder = new ScanBuilder(assets, reading, answers, (share) => current?.progress(share))
  },
  shape: ({ tapes }: { tapes: Tape[] }, context: CallContext) => step(context, (b) => b.shape(tapes)),
  clothes: (_: null, context: CallContext) => step(context, (b) => b.clothes()),
  hair: (_: null, context: CallContext) => step(context, (b) => b.hair()),
  paint: async ({ photo, id }: { photo: Rgba; id: string }, context: CallContext) => {
    const scan = await step(context, (b) => b.paint(photo, id))
    return transfer(scan, buffers(scan))
  },
}
export type ScanHandlers = typeof handlers

serve(handlers)
