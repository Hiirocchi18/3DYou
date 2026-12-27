/**
 * A scan as one block of bytes, and hair as another. Both work in Node too, where pictures are stored as plain
 * pixels, so tools and tests can keep scans on disk.
 */
import type { GarmentSlot, Glint, Scan, ScanGarment, ScanNote, Strands, SurfaceMaps } from '@/avatar/types'
import { averageShape, VERTS } from '@/body/BodyModel'
import { PUPIL } from '@/body/eyes'
import { SKIN_BONE_COUNT } from '@/body/skeleton'
import type { Rgba } from '@/core/image'
import type { Quat, Vec3 } from '@/core/vec'
import { below, count, finite, open, packMetres, shut, take, unpackMetres, type Arrays, type Packed } from './bytes'
import { fields, isFields, isName, number, readExpression, readOutfit, readPose, readShape, text, vec3, vector } from './check'
import { damaged, ProjectError } from './errors'
import { getPicture, PixelBudget, putPicture, type PictureInfo } from './pictures'

export const SCAN_VERSION = 1

/** Rounding of measures: a thousandth of a millimetre on the body, two hundredths for hair. */
const FINE = 1e-6
const HAIR = 2e-5

const SLOTS: readonly GarmentSlot[] = ['top', 'bottom', 'dress', 'outer', 'shoes', 'socks', 'hat', 'glasses', 'accessory']
const NOTES: readonly (ScanNote | 'shoes-guessed')[] = ['shoes-guessed', 'feet-hidden', 'legs-hidden', 'hands-hidden', 'face-small', 'face-hidden', 'side-view', 'back-view', 'low-resolution', 'hat', 'mask', 'dark-glasses', 'close-up-unused']
const MOST = { garments: 16, vertices: 400_000, triangles: 800_000, strands: 150_000, points: 64 }

function putStrands(strands: Strands, key: string, arrays: Arrays) {
  arrays[`${key}.positions`] = packMetres(strands.positions, HAIR)
  arrays[`${key}.colors`] = strands.colors
  arrays[`${key}.radii`] = strands.radii
  arrays[`${key}.roots`] = strands.roots
  return { count: strands.count, points: strands.points }
}

function getStrands(info: unknown, key: string, arrays: Packed): Strands | null {
  if (info === null || info === undefined) return null
  const from = fields(info)
  const n = count(from.count, 0, MOST.strands, 'The number of hairs')
  const points = count(from.points, 2, MOST.points, 'The points per hair')
  return {
    count: n,
    points,
    positions: unpackMetres(arrays[`${key}.positions`], n * points, HAIR, 10, 'The hair'),
    colors: take(arrays[`${key}.colors`], Uint8Array, n * points * 3, 'The colour of the hair'),
    radii: finite(take(arrays[`${key}.radii`], Float32Array, n, 'The thickness of the hair'), n, 0.05, 'The thickness of the hair'),
    roots: below(take(arrays[`${key}.roots`], Uint16Array, n * 3, 'The roots of the hair'), VERTS, 'The roots of the hair'),
  }
}

export const packStrands = (strands: Strands): Promise<Uint8Array<ArrayBuffer>> => {
  const arrays: Arrays = {}
  return shut({ version: SCAN_VERSION, hair: putStrands(strands, 'hair', arrays) }, arrays)
}

export async function unpackStrands(bytes: Uint8Array): Promise<Strands> {
  const { data, arrays } = await open(bytes)
  const strands = getStrands(fields(data).hair, 'hair', arrays)
  if (!strands) throw damaged('There is no hair in this part')
  return strands
}

async function putMaps(maps: SurfaceMaps, key: string, arrays: Arrays, raw?: boolean) {
  const out: Record<string, PictureInfo | null> = {
    color: await putPicture(maps.color, `${key}.color`, 'photo', arrays, raw),
    normal: maps.normal && (await putPicture(maps.normal, `${key}.normal`, 'fine', arrays, raw)),
    extra: maps.extra && (await putPicture(maps.extra, `${key}.extra`, 'fine', arrays, raw)),
    ...(maps.light && { light: await putPicture(maps.light, `${key}.light`, 'fine', arrays, raw) }),
    ...(maps.seen && { seen: await putPicture(maps.seen, `${key}.seen`, 'photo', arrays, raw) }),
  }
  return out
}

async function getMaps(info: unknown, key: string, arrays: Packed, budget: PixelBudget): Promise<SurfaceMaps> {
  const from = fields(info)
  return {
    color: await getPicture(from.color, `${key}.color`, arrays, budget),
    normal: isFields(from.normal) ? await getPicture(from.normal, `${key}.normal`, arrays, budget) : null,
    extra: isFields(from.extra) ? await getPicture(from.extra, `${key}.extra`, arrays, budget) : null,
    ...(isFields(from.light) && { light: await getPicture(from.light, `${key}.light`, arrays, budget) }),
    ...(isFields(from.seen) && { seen: await getPicture(from.seen, `${key}.seen`, arrays, budget) }),
  }
}

export interface PackScanOptions {
  /** Keeps pictures as plain pixels: exact, but ten times as large. Always so outside a browser. */
  raw?: boolean
}

export async function packScan(scan: Scan, { raw }: PackScanOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const arrays: Arrays = {}
  const garments = []
  for (const [i, g] of scan.garments.entries()) {
    const key = `garment${i}`
    arrays[`${key}.bindIds`] = g.bindIds
    arrays[`${key}.bindWeights`] = g.bindWeights
    arrays[`${key}.offsets`] = packMetres(g.offsets, FINE)
    arrays[`${key}.uvs`] = g.uvs
    arrays[`${key}.indices`] = g.indices
    arrays[`${key}.bones`] = g.bones
    arrays[`${key}.weights`] = g.weights
    if (g.glass) arrays[`${key}.normals`] = g.glass.normals
    garments.push({ ...(g.glass && { glass: { from: g.glass.from, opacity: g.glass.opacity, metal: g.glass.metal } }), id: g.id, label: g.label, slot: g.slot, layer: g.layer, roughness: g.roughness, exposed: g.exposed ?? 1, vertices: g.offsets.length / 3, triangles: g.indices.length / 3, maps: await putMaps(g.maps, key, arrays, raw) })
  }
  arrays.residual = packMetres(scan.residual, FINE)
  arrays.light = scan.light
  const { looks, ...shade } = scan.shade ?? {}
  // too small to be worth a codec
  const onEyes = looks && (await Promise.all(looks.map((look, k) => look && putPicture(look, `eye${k}`, 'fine', arrays, true))))
  const { id, shape, pose, expression, gaze, camera, eyes, tones, notes } = scan
  return shut(
    {
      version: SCAN_VERSION,
      id, shape, pose, expression, gaze, camera, eyes, tones, notes, garments,
      ...(scan.framed && { framed: true }),
      ...(scan.spare?.length && { spare: scan.spare }),
      shade: scan.shade && { ...shade, ...(onEyes && { looks: onEyes }) },
      residual: scan.residual.length / 3,
      photo: await putPicture(scan.photo, 'photo', 'photo', arrays, raw),
      body: await putMaps(scan.body, 'body', arrays, raw),
      hair: scan.hair && putStrands(scan.hair, 'hair', arrays),
      beard: scan.beard && putStrands(scan.beard, 'beard', arrays),
    },
    arrays,
  )
}

function getCamera(v: unknown): Scan['camera'] {
  const from = fields(v)
  const rotation = vector(from.rotation, 4, 1.01)
  if (!rotation || Math.abs(Math.hypot(...rotation) - 1) > 0.01) throw damaged('The camera of the photo is incomplete')
  const positive = (key: 'width' | 'height' | 'focal') => {
    const x = number(from[key], 0, 1e6, 0)
    if (x <= 0) throw damaged('The camera of the photo is incomplete')
    return x
  }
  return {
    width: positive('width'),
    height: positive('height'),
    focal: positive('focal'),
    cx: number(from.cx, -1e6, 1e6, 0),
    cy: number(from.cy, -1e6, 1e6, 0),
    position: vec3(from.position, 1000, [0, 1, 4]),
    rotation: rotation as Quat,
  }
}

async function getGarment(v: unknown, key: string, arrays: Packed, budget: PixelBudget): Promise<ScanGarment> {
  const from = fields(v)
  const n = count(from.vertices, 3, MOST.vertices, 'The size of a garment')
  const triangles = count(from.triangles, 1, MOST.triangles, 'The size of a garment')
  const slot = SLOTS.find((s) => s === from.slot)
  if (!slot || !isName(from.id)) throw damaged('A garment has no name or place')
  const floats = (part: string, size: number, limit: number) => finite(take(arrays[`${key}.${part}`], Float32Array, n * size, 'A garment'), n * size, limit, 'A garment')
  const glass = isFields(from.glass) ? fields(from.glass) : null
  return {
    ...(glass && { glass: { from: count(glass.from, 0, triangles * 3, 'The lenses of glasses'), normals: floats('normals', 3, 1.01), opacity: number(glass.opacity, 0, 1, 0.05), metal: glass.metal === true } }),
    id: from.id,
    label: text(from.label, 80, 'Photo garment'),
    slot,
    layer: number(from.layer, -100, 1000, 0),
    bindIds: below(take(arrays[`${key}.bindIds`], Uint16Array, n * 3, 'A garment'), VERTS, 'A garment'),
    bindWeights: floats('bindWeights', 3, 1000),
    offsets: unpackMetres(arrays[`${key}.offsets`], n, FINE, 10, 'A garment'),
    uvs: floats('uvs', 2, 1000),
    indices: below(take(arrays[`${key}.indices`], Uint32Array, triangles * 3, 'A garment'), n, 'A garment'),
    bones: below(take(arrays[`${key}.bones`], Uint16Array, n * 4, 'A garment'), SKIN_BONE_COUNT, 'A garment'),
    weights: floats('weights', 4, 1.01),
    maps: await getMaps(from.maps, key, arrays, budget),
    roughness: number(from.roughness, 0, 1, 0.9),
    exposed: number(from.exposed, 0.1, 10, 1),
  }
}

const pair = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

function getGlint(v: unknown): Glint | null {
  const from = fields(v)
  const towards = vec3(from.towards, 1.01, [0, 0, 0])
  const size = Math.hypot(...towards)
  return size < 0.5 ? null : { towards: towards.map((x) => x / size) as Vec3, power: vec3(from.power, 1000, [0, 0, 0]).map((x) => Math.max(0, x)) as Vec3 }
}

/** Reads what packScan wrote. Throws a ProjectError when anything is missing, too large or not a number. */
export async function unpackScan(bytes: Uint8Array): Promise<Scan> {
  const { data, arrays } = await open(bytes)
  const from = fields(data)
  if (typeof from.version === 'number' && from.version > SCAN_VERSION) throw new ProjectError('newer', 'This project was made with a newer version of 3DYou. Reload the page to get that version, then open it again.')
  if (from.version !== SCAN_VERSION || !isName(from.id)) throw damaged('The scan has no version or name')
  if (!Array.isArray(from.garments) || from.garments.length > MOST.garments) throw damaged('The list of clothes is missing or too long')
  const vertices = from.residual === 0 ? 0 : count(from.residual, VERTS, VERTS, 'The surface of the body')
  const budget = new PixelBudget()
  const garments: ScanGarment[] = []
  for (const [i, g] of from.garments.entries()) garments.push(await getGarment(g, `garment${i}`, arrays, budget))
  const gaze = fields(from.gaze)
  const eyes = fields(from.eyes)
  const shade = fields(from.shade)
  const tones = fields(from.tones)
  const body = await getMaps(from.body, 'body', arrays, budget)
  // before highlights had a place of their own, red said what the photo had seen: shown as light it would blind
  if (!from.shade && body.extra) for (let i = 0; i < body.extra.data.length; i += 4) body.extra.data[i] = 0
  const tone = (v: unknown, fallback: Vec3) => vec3(v, 4, fallback).map((x) => Math.max(0, x)) as Vec3
  const looks = (await Promise.all([0, 1].map((k) => (isFields(pair(shade.looks)[k]) ? getPicture(pair(shade.looks)[k], `eye${k}`, arrays, budget) : null)))) as [Rgba | null, Rgba | null]
  return {
    id: from.id,
    photo: await getPicture(from.photo, 'photo', arrays, budget),
    shape: readShape(from.shape, averageShape()),
    ...(from.framed === true ? { framed: true } : null),
    residual: unpackMetres(arrays.residual, vertices, FINE, 1, 'The surface of the body'),
    pose: readPose(from.pose),
    expression: readExpression(from.expression),
    gaze: { yaw: number(gaze.yaw, -1.5, 1.5, 0), pitch: number(gaze.pitch, -1.5, 1.5, 0) },
    camera: getCamera(from.camera),
    light: finite(take(arrays.light, Float32Array, 27, 'The light of the photo'), 27, 1000, 'The light of the photo'),
    body,
    eyes: { iris: tone(eyes.iris, [0.09, 0.05, 0.03]), rim: tone(eyes.rim, [0.03, 0.02, 0.012]), white: tone(eyes.white, [0.6, 0.56, 0.52]), lashes: number(eyes.lashes, 0, 1, 0.5), pupil: number(eyes.pupil, 0.1, 0.7, PUPIL) },
    shade: { eyes: [0, 1].map((k) => tone(pair(shade.eyes)[k], [0.52, 0.46, 0.42])) as [Vec3, Vec3], mouth: tone(shade.mouth, [0.95, 0.92, 0.88]), ...(shade.deep ? { deep: tone(shade.deep, [1, 1, 1]) } : null), ...(shade.enamel ? { enamel: tone(shade.enamel, [1, 1, 1]) } : null), glints: [0, 1].map((k) => getGlint(pair(shade.glints)[k])) as [Glint | null, Glint | null], ...(shade.looks ? { looks } : null) },
    tones: { skin: tone(tones.skin, [0.5, 0.3, 0.2]), lips: tone(tones.lips, [0.4, 0.15, 0.13]), hair: tone(tones.hair, [0.03, 0.02, 0.01]), brows: tone(tones.brows, [0.03, 0.02, 0.01]) },
    garments,
    ...(Array.isArray(from.spare) && from.spare.length ? { spare: readOutfit(from.spare) } : null),
    hair: getStrands(from.hair, 'hair', arrays),
    beard: getStrands(from.beard, 'beard', arrays),
    notes: Array.isArray(from.notes) ? NOTES.filter((note): note is ScanNote => (from.notes as unknown[]).includes(note)) : [],
  }
}
