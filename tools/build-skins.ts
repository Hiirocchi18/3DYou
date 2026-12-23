/**
 * Builds public/assets/skins/: the CC0 MakeHuman skins for avatars without a photo, a small catalogue with
 * neutral labels, and a tileable relief of pores and creases. The area below the base layer becomes plain
 * skin, painted scalp hair is taken off (hair is drawn separately) and unused texture space is filled.
 * Run after build-head.ts: npx tsx --tsconfig tsconfig.test.json tools/build-skins.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { BodyModel } from '@/body/BodyModel'
import type { BodyPackData } from '@/body/pack'
import { byteToLinear, floatImage, linearToLab, linearToSrgb, plane, pullPush } from '@/core/image'
import { readPack } from '@/core/pack'
import { rasterUv } from '@/core/raster'
import { triangulate } from '@/core/mesh'
import { MASK_PLANES, MASK_SIZE, type HeadPackData, type MaskPlane } from '@/render/headPack'
import { ImageCoder, type Pixels } from './lib/browser'
import { SOURCES } from './lib/makehuman'

const OUT = 'public/assets/skins'
const FROM = `${SOURCES}/makehuman-assets/skins`
const SIZE = 2048
mkdirSync(OUT, { recursive: true })

// from light to deep, a mix of surface character; the folder names of the source never leave this file
const FILES: (string | [file: string, gain: [number, number, number]])[] = [
  'young_caucasian_female/young_lightskinned_female_diffuse.png',
  'young_caucasian_male/young_lightskinned_male_diffuse.png',
  'old_caucasian_female/old_lightskinned_female_diffuse.png',
  'young_asian_female/young_lightskinned_female_diffuse3.png',
  'young_caucasian_male2/young_lightskinned_male_diffuse2.png',
  'middleage_caucasian_male/middleage_lightskinned_male_diffuse.png',
  'young_asian_male/young_lightskinned_male_diffuse3.png',
  'old_asian_male/old_lightskinned_male_diffuse2.png',
  // the source has no brown tones between tan and deep, so two are made by lifting a deep one
  ['middleage_african_male/middleage_darkskinned_male_diffuse.png', [3, 3, 2.9]],
  ['young_african_female/young_darkskinned_female_diffuse.png', [2, 2.1, 2.05]],
  'middleage_african_male/middleage_darkskinned_male_diffuse.png',
  'young_african_female/young_darkskinned_female_diffuse.png',
  'young_african_male/young_darkskinned_male_diffuse.png',
]

const coder = await ImageCoder.open()
const model = new BodyModel(await readPack<BodyPackData>(new Uint8Array(readFileSync('public/assets/body.pack'))))
const raster = rasterUv(model.uvs, triangulate(model.uvQuads), SIZE)
const masks = await coder.read('public/assets/head/masks.webp')
const scalpAt = MASK_PLANES.indexOf('scalp')
const scalp = (x: number, y: number) => {
  const sx = (scalpAt % 4) * MASK_SIZE + Math.min(MASK_SIZE - 1, x >> 1)
  const sy = Math.floor(scalpAt / 4) * MASK_SIZE + Math.min(MASK_SIZE - 1, y >> 1)
  return masks.data[(sy * masks.width + sx) * 4] / 255
}

/** 1 keeps the painted texel, 0 replaces it with its surroundings. */
const keep = plane(SIZE, SIZE)
for (let i = 0; i < keep.data.length; i++) {
  const t = raster.triangle[i]
  if (t >= 0 && !model.baseLayer.hidden[t >> 1]) keep.data[i] = 1
}
/** Distance-like falloff so that filled areas join without an edge. */
function feather(weight: Float32Array, steps: number) {
  for (let s = 0; s < steps; s++) {
    const from = weight.slice()
    for (let y = 1; y < SIZE - 1; y++)
      for (let x = 1; x < SIZE - 1; x++) {
        const i = y * SIZE + x
        if (from[i] > 0) weight[i] = Math.min(from[i], Math.min(from[i - 1], from[i + 1], from[i - SIZE], from[i + SIZE]) + 1 / steps)
      }
  }
}

/** Turns 0 at the start points and a large number elsewhere into distances in texels, optionally within islands only. */
function spread(distance: Float32Array, islands = false) {
  const relax = (i: number, j: number, step: number) => {
    if (islands && raster.triangle[i] < 0) return
    if (distance[j] + step < distance[i]) distance[i] = distance[j] + step
  }
  for (let i = SIZE + 1; i < distance.length; i++) {
    relax(i, i - 1, 1)
    relax(i, i - SIZE, 1)
    relax(i, i - SIZE - 1, 1.414)
    relax(i, i - SIZE + 1, 1.414)
  }
  for (let i = distance.length - SIZE - 2; i >= 0; i--) {
    relax(i, i + 1, 1)
    relax(i, i + SIZE, 1)
    relax(i, i + SIZE + 1, 1.414)
    relax(i, i + SIZE - 1, 1.414)
  }
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Share of the plain average tone: 1 deep inside the scalp, so that both sides of the seam at the back match. */
const plain = new Float32Array(SIZE * SIZE)

const onHead = (i: number) => i % SIZE > 0.62 * SIZE && i < 0.852 * SIZE * SIZE

/** Texels of the island that holds the area below the base layer. Tongue and gums lie next to it in the map, but are red. */
const onTrunk = (() => {
  const { uvQuads, baseLayer } = model
  const parent = Int32Array.from({ length: model.uvs.length / 2 }, (_, i) => i)
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  for (let q = 0; q < uvQuads.length; q += 4) for (let k = 1; k < 4; k++) parent[find(uvQuads[q + k])] = find(uvQuads[q])
  const votes = new Map<number, number>()
  for (let q = 0; q < uvQuads.length; q += 4) if (baseLayer.hidden[q >> 2]) votes.set(find(uvQuads[q]), (votes.get(find(uvQuads[q])) ?? 0) + 1)
  const [trunk] = [...votes].sort((a, b) => b[1] - a[1])[0]
  return (i: number) => raster.triangle[i] >= 0 && find(uvQuads[(raster.triangle[i] >> 1) * 4]) === trunk
})()

/** 0 where painted hair may be: the scalp and two centimetres around it. Rises to 1 over a little more than another one. */
const bald = new Float32Array(SIZE * SIZE).fill(1)
{
  const REACH = 50
  const SOFT = 34
  const distance = new Float32Array(SIZE * SIZE).fill(1e6)
  for (let i = 0; i < distance.length; i++) if (onHead(i) && raster.triangle[i] >= 0 && scalp(i % SIZE, Math.floor(i / SIZE)) > 0.1) distance[i] = 0
  spread(distance)
  const inside = Float32Array.from(raster.triangle, (t, i) => (t < 0 || !onHead(i) || scalp(i % SIZE, Math.floor(i / SIZE)) > 0.1 ? 1e6 : 0))
  // the neighbouring island in the map may be another part of the body
  spread(inside, true)
  for (let i = 0; i < plain.length; i++) if (onHead(i)) plain[i] = Math.min(1, inside[i] / 170)
  // painted hair reaches farthest down in front of the ears
  for (let i = 0; i < bald.length; i++) {
    const temple = Math.min(1, Math.max(0, (Math.abs(i / SIZE / SIZE - 0.516) - 0.07) / 0.04))
    bald[i] = Math.min(1, Math.max(0, (distance[i] - REACH - temple * 46) / SOFT))
  }
}

/** 1 where painted brows may be: around the brow cards, but not on the lids. */
const browZone = new Float32Array(SIZE * SIZE)
{
  const head = (await readPack<HeadPackData>(new Uint8Array(readFileSync('public/assets/head/head.pack')))).data
  const [left, bottom, width, height] = head.faceRect
  const face = (name: MaskPlane, i: number) => {
    const x = Math.floor((((i % SIZE) + 0.5) / SIZE - left) / width * MASK_SIZE)
    const y = Math.floor((1 - (1 - (Math.floor(i / SIZE) + 0.5) / SIZE - bottom) / height) * MASK_SIZE)
    if (x < 0 || y < 0 || x >= MASK_SIZE || y >= MASK_SIZE) return 0
    const k = MASK_PLANES.indexOf(name)
    return masks.data[((Math.floor(k / 4) * MASK_SIZE + y) * masks.width + (k % 4) * MASK_SIZE + x) * 4] / 255
  }
  const distance = Float32Array.from(browZone, (_, i) => (face('brow', i) > 0.5 ? 0 : 1e6))
  spread(distance)
  const mm = 0.001 / head.uvScale.head * SIZE
  for (let i = 0; i < browZone.length; i++) if (distance[i] < 14 * mm) browZone[i] = (1 - smooth(8 * mm, 14 * mm, distance[i])) * (1 - smooth(0.3, 0.6, face('shadow', i)))
}

const noise = (seed: number) => {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

interface Entry {
  id: string
  file: string
  label: string
  /** Mean colour of the face as sRGB hex, for the swatch. */
  color: string
}
const entries: (Entry & { lightness: number })[] = []
for (const source of FILES) {
  const [file, gain] = typeof source === 'string' ? [source, null] : source
  const image = await coder.read(`${FROM}/${file}`, SIZE)
  const px = image.data
  // palms and soles are light already, so the lift fades towards white
  if (gain) for (let i = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) px[i + c] = Math.round(linearToSrgb((byteToLinear(px[i + c]) * gain[c]) / (1 + byteToLinear(px[i + c]) * (gain[c] - 1) * 1.6)) * 255)
  // reference tone: the forehead and cheeks, in a window of the face without features
  const tone = [0, 0, 0]
  let count = 0
  for (let y = Math.floor(0.3 * SIZE); y < 0.65 * SIZE; y += 3)
    for (let x = Math.floor(0.79 * SIZE); x < 0.93 * SIZE; x += 3) {
      const t = raster.triangle[y * SIZE + x]
      if (t < 0 || scalp(x, y) > 0.02) continue
      for (let c = 0; c < 3; c++) tone[c] += byteToLinear(px[(y * SIZE + x) * 4 + c])
      count++
    }
  for (let c = 0; c < 3; c++) tone[c] /= count

  const weight = keep.data.slice()
  // islands do not touch in reality, so the feathering must not start at their outer borders
  const outside = Uint8Array.from(raster.triangle, (t) => (t < 0 ? 1 : 0))
  for (let i = 0; i < weight.length; i++) if (outside[i]) weight[i] = 1
  feather(weight, 14)
  for (let i = 0; i < weight.length; i++) if (outside[i]) weight[i] = 0

  for (let i = 0; i < weight.length; i++) weight[i] = Math.min(weight[i], bald[i])

  // the scalp takes its tone from the face and the rest from the body, although they are neighbours in the map
  const filled = floatImage(SIZE, SIZE, 3)
  const headOnly = floatImage(SIZE, SIZE, 3)
  for (let i = 0; i < weight.length; i++) for (let c = 0; c < 3; c++) headOnly.data[i * 3 + c] = filled.data[i * 3 + c] = byteToLinear(px[i * 4 + c])
  pullPush(filled, { width: SIZE, height: SIZE, data: Float32Array.from(weight, (w, i) => (w >= 0.999 && onTrunk(i) ? 1 : 0)) })
  pullPush(headOnly, { width: SIZE, height: SIZE, data: Float32Array.from(weight, (w, i) => (w >= 0.999 && onHead(i) && !browZone[i] ? 1 : 0)) })
  // painted brows would lie beside the brow cards: what is darker than its surroundings there goes away
  const ratio = new Float32Array(browZone.length)
  for (let i = 0; i < ratio.length; i++) if (browZone[i]) ratio[i] = byteToLinear(px[i * 4 + 1]) / headOnly.data[i * 3 + 1]
  for (let i = 0; i < ratio.length; i++) {
    if (!browZone[i]) continue
    let sum = 0
    let n = 0
    for (let y = -6; y <= 6; y += 2)
      for (let x = -6; x <= 6; x += 2) {
        const r = ratio[i + y * SIZE + x]
        if (r > 0) {
          sum += r
          n++
        }
      }
    weight[i] = Math.min(weight[i], 1 - browZone[i] * (1 - smooth(0.88, 1, sum / n)))
  }
  // the average tone of the scalp is that of the skin along the hairline
  const crown = [0, 0, 0]
  let border = 0
  for (let i = 0; i < plain.length; i += 7) {
    if (!(plain[i] > 0 && plain[i] < 0.05) || raster.triangle[i] < 0) continue
    for (let c = 0; c < 3; c++) crown[c] += headOnly.data[i * 3 + c]
    border++
  }
  for (let c = 0; c < 3; c++) crown[c] /= border
  for (let i = 0; i < weight.length; i++) if (onHead(i)) for (let c = 0; c < 3; c++) filled.data[i * 3 + c] = headOnly.data[i * 3 + c] * (1 - plain[i]) + crown[c] * plain[i]
  // a little mottling, otherwise filled skin looks like plastic next to painted skin
  const random = noise(7)
  const grid = 256
  const mottle = Float32Array.from({ length: grid * grid }, () => random() - 0.5)
  const fine = Float32Array.from({ length: SIZE * SIZE }, () => random() - 0.5)
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x
      const w = weight[i]
      const gx = ((x + 0.5) / SIZE) * grid - 0.5
      const gy = ((y + 0.5) / SIZE) * grid - 0.5
      const x0 = Math.floor(gx)
      const y0 = Math.floor(gy)
      const at = (a: number, b: number) => mottle[((b + grid) % grid) * grid + ((a + grid) % grid)]
      const fx = gx - x0
      const fy = gy - y0
      const m = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
      const grain = 1 + m * 0.07 + (fine[i] + fine[(i + 1) % fine.length] + fine[(i + SIZE) % fine.length]) * 0.035
      for (let c = 0; c < 3; c++) {
        const own = byteToLinear(px[i * 4 + c])
        const v = own * w + filled.data[i * 3 + c] * (c === 0 ? 1 + (grain - 1) * 0.6 : grain) * (1 - w)
        px[i * 4 + c] = Math.round(linearToSrgb(v) * 255)
      }
      px[i * 4 + 3] = 255
    }

  const [l, a, b] = linearToLab(tone[0], tone[1], tone[2])
  const hue = (Math.atan2(b, a) * 180) / Math.PI
  const depth = l > 75.5 ? 'Very light' : l > 70.5 ? 'Light' : l > 64 ? 'Medium' : l > 53 ? 'Tan' : l > 41 ? 'Brown' : l > 28.5 ? 'Deep' : 'Very deep'
  const undertone = hue > 60.5 ? 'golden' : hue > 57.5 ? 'warm' : hue > 52 ? 'neutral' : 'rosy'
  const color = `#${tone.map((v) => Math.round(linearToSrgb(v) * 255).toString(16).padStart(2, '0')).join('')}`
  let quality = 0.95
  let bytes = await coder.webp(image, quality)
  while (bytes.length > 620_000) bytes = await coder.webp(image, (quality -= 0.03))
  entries.push({ id: '', file: '', label: `${depth}, ${undertone}`, color, lightness: l })
  writeFileSync(`${OUT}/tmp-${entries.length}.webp`, bytes)
  console.log(entries.length, `${depth}, ${undertone}`, 'L', l.toFixed(1), 'hue', hue.toFixed(0), color, (bytes.length / 1000).toFixed(0), 'kB')
}
const { renameSync } = await import('node:fs')
const order = entries.map((e, i) => ({ e, i })).sort((x, y) => y.e.lightness - x.e.lightness)
const used = new Map<string, number>()
const catalogue: Entry[] = order.map(({ e, i }, k) => {
  const id = `skin-${k + 1}`
  renameSync(`${OUT}/tmp-${i + 1}.webp`, `${OUT}/${id}.webp`)
  const n = (used.get(e.label) ?? 0) + 1
  used.set(e.label, n)
  return { id, file: `assets/skins/${id}.webp`, label: n > 1 ? `${e.label} ${n}` : e.label, color: e.color }
})
writeFileSync(`${OUT}/skins.json`, `${JSON.stringify(catalogue, null, 2)}\n`)

// --- relief: a net of fine creases around small plateaus, with pores where creases meet ---
{
  const N = 512
  const random = noise(11)
  const height = new Float32Array(N * N)
  const cells = (n: number, jitter: number) => {
    const seeds = Array.from({ length: n * n }, (_, i) => [(i % n) + 0.5 + (random() - 0.5) * jitter, Math.floor(i / n) + 0.5 + (random() - 0.5) * jitter, random()])
    return (x: number, y: number): [number, number, number] => {
      const gx = (x / N) * n
      const gy = (y / N) * n
      let d1 = 9
      let d2 = 9
      let id = 0
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const cx = Math.floor(gx) + ox
          const cy = Math.floor(gy) + oy
          const s = seeds[((cy + n) % n) * n + ((cx + n) % n)]
          const px = Math.floor(cx / n) * n + s[0] - gx
          const py = Math.floor(cy / n) * n + s[1] - gy
          const d = Math.hypot(px, py)
          if (d < d1) {
            d2 = d1
            d1 = d
            id = s[2]
          } else if (d < d2) d2 = d
        }
      return [d1, d2, id]
    }
  }
  const large = cells(22, 0.95)
  const small = cells(44, 0.95)
  const pores = cells(15, 0.8)
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const [a1, a2, id] = large(x, y)
      const [b1, b2, id2] = small(x, y)
      const [p1, , size] = pores(x, y)
      const crease = 1 - Math.exp(-(((a2 - a1) / 0.17) ** 2))
      const finer = 1 - Math.exp(-(((b2 - b1) / 0.22) ** 2))
      const pore = Math.exp(-((p1 / (0.09 + 0.09 * size)) ** 2))
      height[y * N + x] = crease * 0.5 + finer * 0.28 + id * 0.12 + id2 * 0.08 - pore * (0.6 + 0.5 * size)
    }
  const relief: Pixels = { width: N, height: N, data: new Uint8ClampedArray(N * N * 4) }
  const at = (x: number, y: number) => height[((y + N) % N) * N + ((x + N) % N)]
  let low = Infinity
  let high = -Infinity
  for (const h of height) {
    low = Math.min(low, h)
    high = Math.max(high, h)
  }
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) / 8
      const dy = (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1) - at(x - 1, y + 1) - 2 * at(x, y + 1) - at(x + 1, y + 1)) / 8
      const n = [-dx * 5, -dy * 5, 1]
      const l = Math.hypot(...n)
      relief.data.set([(n[0] / l) * 127.5 + 127.5, (n[1] / l) * 127.5 + 127.5, ((at(x, y) - low) / (high - low)) * 255, 255], (y * N + x) * 4)
    }
  const bytes = await coder.webp(relief, 0.92)
  writeFileSync(`${OUT}/relief.webp`, bytes)
  console.log('relief', bytes.length)
}
await coder.close()
