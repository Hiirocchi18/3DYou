/**
 * What a hat in the photo means for the steps of a scan: its shape on this head, the garment, and the hair below it. The
 * photo does not show that hair, so it grows as usual on the scalp in the colour of the hair that can be seen, and lies
 * pressed under the hat; whatever reaches out below the edge is the hair of the photo. Without the hat nobody is bald.
 */
import { wear, type Hex, type OutfitItem } from '@/avatar/spec'
import type { PhotoHairInput, ScanGarment, Strands } from '@/avatar/types'
import type { BodyModel } from '@/body/BodyModel'
import { SKIN_VERTS } from '@/body/BodyModel'
import { BONE } from '@/body/skeleton'
import { luminance, sampleLinear, samplePlane, srgbToLinear, linearToSrgb, type Plane } from '@/core/image'
import { clamp, smoothstep } from '@/core/linalg'
import type { DepthBuffer, PhotoCamera } from '@/core/raster'
import { fitHat, type HatKind, type HatShape } from '@/fit/hat'
import { viewCamera } from '@/fit/surface'
import { aboveHairline, hash, skullOf } from '@/hair/scalp'
import { hatCover, type Hat } from '@/photo/hat'
import type { Detail, View } from '@/photo/types'
import { bakeHat } from './hat'
import { least, shade } from './light'

/** Metres that hair under a hat stands off the scalp, and how far beside the head it is still taken for hair of the head. */
const PRESSED = 0.005
const BESIDE = 0.004
/** Room between the hair and the outside of the hat. */
const ROOM = 0.005

/** Millimetres between the outline of the shape and that of the photo from which on it is another hat. */
const MOST_MISS = 12

export interface HatPlace {
  hat: Hat
  /** The view in which the hat was found, with the whole person in its matte. */
  view: View
  camera: PhotoCamera
  /** Base vertices at rest, the triangles of the skin, and the matrices of all bones from rest to the photo. */
  rest: Float32Array
  triangles: Uint32Array
  matrices: Float32Array
}

const headOf = (matrices: Float32Array) => matrices.subarray(BONE.head * 16, BONE.head * 16 + 16)

export function shapeOfHat({ hat, view, camera, rest, triangles, matrices }: HatPlace): HatShape | null {
  if (hat.rough) return null
  const shape = fitHat({ rest, triangles, middle: skullOf(rest).center }, { mask: hat.mask, person: view.matte, camera: viewCamera(camera, view.crop, view.size), matrix: headOf(matrices) })
  return shape && shape.miss < MOST_MISS ? shape : null
}

export interface HatShown {
  shot: { camera: PhotoCamera; color: (x: number, y: number, out: number[]) => void }
  detail: Detail
  /** The photo's light in camera space. */
  light: ArrayLike<number>
  model: BodyModel
}

export function garmentOfHat(place: HatPlace, shape: HatShape, { shot, detail, light, model }: HatShown): ScanGarment | null {
  const { hat, rest } = place
  const m = headOf(place.matrices)
  const weakest = least(light)
  const [, y0] = shape.middle
  const scalp: number[] = []
  for (let v = 0; v < SKIN_VERTS; v++) if (model.skinBones[v * 4] === BONE.head && rest[v * 3 + 1] > y0 - 0.05 && Math.hypot(...[0, 1, 2].map((c) => rest[v * 3 + c] - shape.middle[c])) > 0.06) scalp.push(v)
  return bakeHat({
    shape, rest, scalp, matrix: m, camera: shot.camera,
    color: (x, y, out) => shot.color(x, y, out),
    inside: hatCover(hat, detail, -2.2),
    lamp: ([x, y, z], out) => {
      shade(light, m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z, out)
      for (let c = 0; c < 3; c++) out[c] = Math.max(weakest, out[c])
    },
  })
}

/** The hat of the wardrobe that comes closest to one that cannot be copied, in the colour that the photo shows. */
export function spareHat({ hat, matrices }: HatPlace, kind: HatKind | null, face: boolean, { shot, detail, light }: Pick<HatShown, 'shot' | 'detail' | 'light'>): OutfitItem {
  const inside = hatCover(hat, detail, -4)
  const list: number[][] = []
  const { width, height } = detail.image
  const step = Math.max(1, Math.round(Math.max(width, height) / 700))
  for (let y = 0; y < height; y += step)
    for (let x = 0; x < width; x += step) {
      if (inside(x, y) < 0.9) continue
      const rgb = [0, 0, 0]
      shot.color(x, y, rgb)
      list.push(rgb)
    }
  list.sort((a, b) => luminance(a[0], a[1], a[2]) - luminance(b[0], b[1], b[2]))
  // the shaded half tells little about a colour
  const part = list.slice(Math.floor(list.length * 0.5), Math.ceil(list.length * 0.85))
  const m = headOf(matrices)
  const lit = [0, 0, 0]
  shade(light, m[4] * 0.6 + m[8] * 0.8, m[5] * 0.6 + m[9] * 0.8, m[6] * 0.6 + m[10] * 0.8, lit)
  const weakest = least(light)
  const color = [0, 1, 2].map((c) => (part.length ? part.reduce((sum, v) => sum + v[c], 0) / part.length : 0.02) / Math.max(weakest, lit[c]))
  const hex: Hex = `#${color.map((v) => Math.round(255 * linearToSrgb(clamp(v, 0.008, 0.8))).toString(16).padStart(2, '0')).join('')}`
  // a face that nobody finds is one that looks aside, and what sits flat on such a head is a cap more often than a beanie
  const garment = kind === 'brim' ? 'fedora' : kind === 'cap' || (!kind && !face) ? 'cap' : 'beanie'
  return wear(garment, { colors: garment === 'cap' ? { main: hex, peak: hex } : { main: hex } })
}

type Measured = PhotoHairInput['head'] & { model?: DepthBuffer }

/** The photo as the hair builder should see it: without the hat, and with short hair where the scalp below it is. */
export function hairUnderHat(input: PhotoHairInput, hat: Hat, triangles: ArrayLike<number>): PhotoHairInput {
  const tone = toneOfHair(input.head.view, hat)
  const skull = skullOf(input.rest)
  const change = (surface: Measured): Measured => {
    const { view, camera, model, depth } = surface
    const { size, classes } = view
    const share = shareOf(hat, view)
    const image = { ...view.image, data: view.image.data.slice() }
    const planes = Object.fromEntries(Object.entries(classes).map(([name, p]: [string, Plane]) => [name, { ...p, data: p.data.slice() }])) as unknown as View['classes']
    const names = Object.keys(planes) as (keyof View['classes'])[]
    const matte = { ...view.matte, data: view.matte.data.slice() }
    const deep = { ...depth, data: depth.data.slice() }
    const inverse = model?.inverse.data
    const reach = Math.max(1, Math.round(BESIDE * camera.focal * (inverse ? middleOf(inverse) : 1)))
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const i = y * size + x
        if (share[i] < 0.3) continue
        // just beside the head its hair goes on
        let at = -1
        for (const [dx, dy] of [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]]) {
          const [u, v] = [x + dx, y + dy]
          if (u < 0 || v < 0 || u >= size || v >= size || !inverse || !(inverse[v * size + u] > 0)) continue
          at = v * size + u
          break
        }
        let to: keyof View['classes'] = 'background'
        if (at >= 0 && model && inverse) {
          const t = model.triangle[at] * 3
          const p = [0, 1, 2].map((c) => ((input.rest[triangles[t] * 3 + c] + input.rest[triangles[t + 1] * 3 + c] + input.rest[triangles[t + 2] * 3 + c]) / 3 - skull.center[c]) / skull.radii[c])
          const l = Math.hypot(...p) || 1
          const height = p[1] * skull.radii[1]
          // hands and shoulders in front of the head keep what they are
          to = height < -0.12 || l > 1.6 ? 'background' : aboveHairline(p[0] / l, p[1] / l, p[2] / l) > 0 ? 'hair' : 'faceSkin'
          deep.data[i] = to === 'background' ? 0 : 1 / inverse[at] - (to === 'hair' ? PRESSED : 0)
        } else deep.data[i] = 0
        for (const name of names) planes[name].data[i] = name === to ? 1 : 0
        matte.data[i] = to === 'background' ? 0 : 1
        const grain = 0.9 + 0.2 * hash(i)
        for (let c = 0; c < 3; c++) image.data[i * 4 + c] = to === 'faceSkin' ? 150 : tone[c] * grain
      }
    return { ...surface, view: { ...view, image, matte, classes: planes }, depth: deep }
  }
  return { ...input, head: change(input.head), body: change(input.body) }
}

/** Inverse distance of the person in the middle. */
function middleOf(inverse: Float32Array): number {
  let [sum, n] = [0, 0]
  for (let i = 0; i < inverse.length; i += 7) {
    if (!(inverse[i] > 0)) continue
    sum += inverse[i]
    n++
  }
  return n ? sum / n : 1
}

/** How much of the hat lies in each pixel of any view. */
function shareOf({ mask, view: from }: Hat, { crop, size }: View): Float32Array {
  const scale = from.size / (2 * from.crop.half)
  const out = new Float32Array(size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (((x + 0.5) / size) * 2 * crop.half + crop.cx - crop.half - from.crop.cx + from.crop.half) * scale
      const v = (((y + 0.5) / size) * 2 * crop.half + crop.cy - crop.half - from.crop.cy + from.crop.half) * scale
      if (u >= 0 && v >= 0 && u <= from.size && v <= from.size) out[y * size + x] = samplePlane(mask, u, v)
    }
  return out
}

/** Colour (sRGB, 0 to 255) of the hair and beard that the hat leaves free, or else of the brows: the darkest that a face has. */
function toneOfHair(view: View, hat: Hat): number[] {
  const { classes, image, size } = view
  const share = shareOf(hat, view)
  const rgb = [0, 0, 0]
  const colours = (from: Plane, least: number) => {
    const list: number[][] = []
    for (let y = 1; y < size - 1; y += 2)
      for (let x = 1; x < size - 1; x += 2) {
        if (share[y * size + x] > 0.02 || from.data[y * size + x] < least) continue
        sampleLinear(image, x + 0.5, y + 0.5, rgb)
        list.push(rgb.slice())
      }
    return list.sort((a, b) => luminance(a[0], a[1], a[2]) - luminance(b[0], b[1], b[2]))
  }
  const hair = colours(classes.hair, 0.8)
  const list = hair.length > 150 ? hair.slice(hair.length >> 2, (hair.length * 3) >> 2) : colours(classes.faceSkin, 0.8).slice(0, 60)
  if (!list.length) return [60, 46, 36]
  const mean = [0, 1, 2].map((c) => list.reduce((sum, v) => sum + v[c], 0) / list.length)
  return mean.map((v) => 255 * linearToSrgb(clamp(v, srgbToLinear(0.04), 0.7)))
}

/** Presses hair under the hat: whatever would come through the cloth lies below it instead. Changes the strands in place. */
export function pressHair(strands: Strands | null, { under }: HatShape, middle: HatShape['middle']): void {
  if (!strands) return
  const { positions: p } = strands
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = [p[i] - middle[0], p[i + 1] - middle[1], p[i + 2] - middle[2]]
    const r = Math.hypot(x, y, z)
    if (r > 0.3) continue
    const { radius, skull, above } = under(p[i], p[i + 1], p[i + 2])
    // below the edge it finds its way back out within two centimetres
    const free = smoothstep(0.002, -0.022, above) * 0.03
    const most = Math.max(skull + 0.001, radius - ROOM) + free
    if (r <= most || free >= 0.0299) continue
    const k = most / r
    p[i] = middle[0] + x * k
    p[i + 1] = middle[1] + y * k
    p[i + 2] = middle[2] + z * k
  }
}
