import { expect, it } from 'vitest'
import { EYE_CHART, EYE_GLOSS, EYE_LIGHT, IRIS, PUPIL } from '@/body/eyes'
import type { Shot } from '@/bake/shot'
import { luminance } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import { lookOnEye, type EyeView } from '@/scan/eyeLook'
import { EyeRaster, joined, split, unmixEye } from '@/scan/unmix'

const RADIUS = 0.015
const CENTRE: Vec3 = [0.02, -0.01, -1]
/** The same light from everywhere: 1 in every channel. */
const EVEN = Float32Array.from({ length: 27 }, (_, i) => (i < 3 ? 1 / 0.282095 : 0))
const SKIN: Vec3 = [0.45, 0.25, 0.17]
const LASHES: Vec3 = [0.03, 0.02, 0.014]

/** An eye that looks into the camera, `iris` pixels being the radius of its iris, with colours of its own at every place. */
function eyeOf(iris: number, paint: (x: number, y: number, part: 'white' | 'iris' | 'pupil') => Vec3) {
  const focal = iris / IRIS / RADIUS
  const camera = { width: 400, height: 300, focal, cx: 200, cy: 150 }
  const toPixel = ([x, y, z]: ArrayLike<number> & Iterable<number>): [number, number] => [camera.cx - (focal * x) / z, camera.cy + (focal * y) / z]
  const [cx, cy] = toPixel(CENTRE)
  const opening = Array.from({ length: 24 }, (_, i): Vec3 => {
    const a = (i / 24) * Math.PI * 2
    return [CENTRE[0] + Math.cos(a) * 0.9 * RADIUS, CENTRE[1] - Math.sin(a) * 0.36 * RADIUS, CENTRE[2]]
  })
  const place = { opening: opening.map(toPixel), iris: [cx, cy] as [number, number], radius: iris }
  // the shares of a raster are exact for colours that hardly change within a pixel
  const raster = new EyeRaster(place, 1000)
  const [much, hued] = raster.draw(0.8, place.iris, PUPIL)
  const pixels = new Map<string, Vec3>()
  raster.pixels.forEach((pixel, i) => {
    const [x, y] = raster.middle(pixel)
    const colours = [...(['white', 'iris', 'pupil'] as const).map((part) => paint((x - cx) / iris, (y - cy) / iris, part)), LASHES, SKIN, SKIN].map(split)
    const sum: Vec3 = [0, 0, 0]
    colours.forEach((colour, p) => colour.forEach((v, c) => (sum[c] += v * (c ? hued : much)[i * 6 + p])))
    pixels.set(`${Math.floor(x)} ${Math.floor(y)}`, joined(sum))
  })
  const colour = (x: number, y: number) => pixels.get(`${Math.floor(x)} ${Math.floor(y)}`) ?? SKIN
  const shot = {
    camera,
    color: (x: number, y: number, out: number[]) => colour(x, y).forEach((v, c) => (out[c] = v)),
    place: (x: number, y: number, z: number, out: Float64Array) => toPixel([x, y, z]).forEach((v, c) => (out[c] = v)),
  } as unknown as Shot
  return { shot, colour, place, opening }
}

const OWN = { white: [0.56, 0.52, 0.49] as Vec3, iris: [0.09, 0.045, 0.02] as Vec3, pupil: PUPIL }
const SHADE: Vec3 = [0.5, 0.5, 0.5]
const usual = { white: [0.28, 0.26, 0.24] as Vec3, iris: [0.045, 0.022, 0.01] as Vec3, pupil: [0.004, 0.004, 0.004] as Vec3 }
const base = { light: EVEN, own: OWN, shade: SHADE, eye: { centre: CENTRE, radius: RADIUS }, sight: [0, 0, 1] as Vec3, headTurn: [0, 0, 0, 1] as EyeView['headTurn'], glint: null }

/** Light and reflection at a place of the picture, given in radii of the iris from the middle, y down. */
function read(look: NonNullable<ReturnType<typeof lookOnEye>>, x: number, y: number) {
  const rows = look.height / 2
  const u = Math.floor(((x * IRIS + 1) / 2) * look.width)
  const v = Math.floor(((-y * IRIS) / EYE_CHART / 2 + 0.5) * rows)
  const at = (row: number, most: number) => [0, 1, 2].map((c) => (look.data[(row * look.width + u) * 4 + c] / 255) ** 2 * most) as Vec3
  return { light: at(v, EYE_LIGHT), gloss: at(v + rows, EYE_GLOSS) }
}

for (const size of [4.5, 12]) {
  it(`finds a shade that falls across an eye of ${size} pixels`, () => {
    const dark = (x: number) => 1 / (1 + Math.exp((x - 0.3) * 6)) * 0.7 + 0.25
    const { shot, colour, place, opening } = eyeOf(size, (x, _, part) => (part === 'pupil' ? [0.002, 0.002, 0.002] : (OWN[part].map((v, c) => v * SHADE[c] * dark(x)) as Vec3)))
    const look = lookOnEye({ ...base, shot, opening, seen: unmixEye(colour, place, usual) })!
    for (const x of [-1.8, -1.4, 1.4, 1.8]) {
      const { light } = read(look, x, 0.1)
      expect(luminance(...light) / dark(x)).toBeGreaterThan(0.8)
      expect(luminance(...light) / dark(x)).toBeLessThan(1.25)
    }
  })

  it(`takes the sky in a dark eye of ${size} pixels for a reflection`, () => {
    const sky: Vec3 = [0.03, 0.05, 0.08]
    const { shot, colour, place, opening } = eyeOf(size, (_, y, part) => (part === 'pupil' ? [0.002, 0.002, 0.002] : (OWN[part].map((v, c) => v * SHADE[c]) as Vec3)).map((v, c) => v + (part !== 'white' && y < 0 ? sky[c] : 0)) as Vec3)
    const look = lookOnEye({ ...base, shot, opening, seen: unmixEye(colour, place, usual) })!
    const above = read(look, 0, -0.6)
    const below = read(look, 0, 0.6)
    expect(above.gloss[2]).toBeGreaterThan(0.035)
    expect(above.gloss[2]).toBeGreaterThan(1.5 * above.gloss[0])
    expect(below.gloss[2]).toBeLessThan(0.3 * above.gloss[2])
  })
}

it('takes no hue from a corner that is nearly black', () => {
  const night: Vec3 = [0.004, 0.006, 0.0095]
  const { shot, colour, place, opening } = eyeOf(12, (x, _, part) => (part === 'pupil' ? [0.002, 0.002, 0.002] : part === 'white' && x > 0 ? night : (OWN[part].map((v, c) => v * SHADE[c]) as Vec3)))
  const { light } = read(lookOnEye({ ...base, shot, opening, seen: unmixEye(colour, place, usual) })!, 1.6, 0.1)
  expect(luminance(...light)).toBeLessThan(0.15)
  expect(light[2] / light[0]).toBeLessThan(1.25)
})

it('says nothing about closed or tiny eyes', () => {
  const { shot, colour, place, opening } = eyeOf(5, (_x, _y, part) => (part === 'pupil' ? [0.002, 0.002, 0.002] : OWN[part]))
  const seen = unmixEye(colour, place, usual)
  expect(lookOnEye({ ...base, shot, seen, opening: opening.map(([x, y, z]) => [x, CENTRE[1] + (y - CENTRE[1]) * 0.01, z]) })).toBeNull()
  const tiny = { ...shot, camera: { ...shot.camera, focal: shot.camera.focal / 6 } } as unknown as Shot
  expect(lookOnEye({ ...base, shot: tiny, seen, opening })).toBeNull()
})
