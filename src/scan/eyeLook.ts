/**
 * The light on an eye as the photo shows it. An eye has a colour for its white and one for its iris, and a renderer would
 * light them evenly. A photo shows more: a shaded corner, the sky in the pupil, lashes that keep the lamp away. So the eye of
 * the avatar is drawn with the blur of the photo and compared with it, pixel by pixel. What differs is light.
 */
import { shade } from '@/bake/light'
import type { Shot } from '@/bake/shot'
import { corneaAt, EYE_CHART, EYE_GLOSS, EYE_LIGHT, IRIS, type Eye } from '@/body/eyes'
import { luminance, type Rgba } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import { rotate, type Quat, type Vec3 } from '@/core/vec'
import { EyeRaster, joined, PARTS, split, type EyeParts, type Settled } from './unmix'

export interface EyeView {
  shot: Shot
  /** Light of the photo in the space of the camera. */
  light: ArrayLike<number>
  /** Light that lies over everything in the photo, see black.ts. The parts below are without it. */
  black?: Vec3
  /** The parts of the eye in the photo, and what shines on it apart from this picture. */
  seen: EyeParts
  glint: Settled['glint']
  /** Colours that the avatar's eye has in the light that gets past the lids. */
  own: { white: Vec3; iris: Vec3; pupil: number }
  shade: Vec3
  /** The avatar's eye in the space of the camera, where it looks, and how the head is turned. */
  eye: Eye
  sight: Vec3
  headTurn: Quat
  /** The opening between the avatar's lids, in the space of the camera. */
  opening: Vec3[]
}

/** The black of a pupil. */
const BLACK = 0.004
/** Radius of an iris in pixels from which on its picture says something, and at which all of it counts. */
const TINY = 1
const PLAIN = 2
/** The finest picture that is taken from a photo: radius of the iris in its pixels. */
const FINE = 40
/** Texels of the picture per pixel of the photo, and the least and the most of them from side to side. */
const DENSITY = 1.3
const SIZES = [24, 192]
/** Hues of the light can differ so much from its brightness. Where the photo is as dark as the first of these, its hue says nothing. */
const HUES = [0.6, 1.65]
const TOO_DARK = [0.004, 0.04]
const DARKEST = 0.05

/** Null when the eye is closed, hidden or too small in the photo. */
export function lookOnEye({ shot, light, black = [0, 0, 0], seen, glint, own, shade: past, eye, sight, headTurn, opening }: EyeView): Rgba | null {
  const { camera } = shot
  const place = new Float64Array(3)
  const inPhoto = (p: Vec3): [number, number] => {
    shot.place(p[0], p[1], p[2], place)
    return [place[0], place[1]]
  }
  const ahead = eye.radius * Math.sqrt(1 - IRIS * IRIS)
  const iris = inPhoto(eye.centre.map((v, c) => v + sight[c] * ahead) as Vec3)
  const pixels = (eye.radius * camera.focal) / Math.max(1e-6, -eye.centre[2])
  const radius = IRIS * pixels
  const known = smoothstep(TINY, PLAIN, radius)
  if (!known) return null
  const raster = new EyeRaster({ opening: opening.map(inPhoto), iris, radius }, FINE)
  const rgb = [0, 0, 0]
  const values = raster.read((x, y) => {
    shot.color(x, y, rgb)
    return rgb.map((v, c) => Math.max(0, v - black[c])) as Vec3
  })

  // --- compare the photo with the avatar ---
  const [much, hued] = raster.draw(seen.blur, iris, own.pupil)
  const lit = [1, 1, 1]
  shade(light, sight[0], sight[1], sight[2], lit)
  const front = [...lit] as Vec3
  const drawn = [own.white, own.iris, [BLACK, BLACK, BLACK] as Vec3].map((v) => split(v.map((x, c) => x * past[c]) as Vec3))
  const lids = [seen.lashes, seen.above, seen.below].map(split)
  const size = raster.width * raster.height
  const [factor, gloss] = [new Float64Array(size * 3), new Float64Array(size * 3)]
  const weight = new Float64Array(size)
  const soft = 2 * (seen.blur ** 2 + 0.29 ** 2)
  let all = 0
  raster.pixels.forEach((pixel, i) => {
    const o = i * PARTS
    const share = 1 - much[o + 3] - much[o + 4] - much[o + 5]
    if (share < 0.25) return
    const [x, y] = raster.middle(pixel)
    // the ball is round, so its sides look elsewhere than its middle
    const [nx, ny] = [(x - camera.cx - ((eye.centre[0] / -eye.centre[2]) * camera.focal)) / pixels, -(y - camera.cy + (eye.centre[1] / -eye.centre[2]) * camera.focal) / pixels]
    shade(light, nx, ny, Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny)), lit)
    const bare = much[o] / Math.max(1e-6, much[o] + much[o + 1] + much[o + 2])
    const lamp = lit.map((l, c) => Math.max(1e-3, lerp(front[c], l, bare)))
    const [mine, theirs] = [[0, 0, 0], [0, 0, 0]] as [Vec3, Vec3]
    for (let c = 0; c < 3; c++) {
      const shares = c ? hued : much
      theirs[c] = values[i * 3 + c]
      for (let p = 0; p < 3; p++) {
        mine[c] += shares[o + p] * drawn[p][c]
        theirs[c] -= shares[o + 3 + p] * lids[p][c]
      }
    }
    const avatar = joined(mine).map((v, c) => Math.max(1e-5, v * lamp[c]))
    const photo = joined(theirs)
    // a dark iris cannot be lit much more than the white beside it, but it can mirror something
    const most = lerp(1, 2.5, smoothstep(0.3, 0.8, bare))
    const level = clamp(luminance(photo[0], photo[1], photo[2]) / luminance(avatar[0], avatar[1], avatar[2]), DARKEST, most)
    const through = much[o] + much[o + 1] + much[o + 2]
    const shine = glint ? Math.exp(-((x - seen.at[0] - glint.at[0] * seen.radius) ** 2 + (y - seen.at[1] - glint.at[1] * seen.radius) ** 2) / soft) / (Math.PI * soft) : 0
    const hue = smoothstep(TOO_DARK[0], TOO_DARK[1], luminance(photo[0], photo[1], photo[2]))
    for (let c = 0; c < 3; c++) {
      const f = clamp(photo[c] / avatar[c], lerp(1, HUES[0], hue) * level, lerp(1, HUES[1], hue) * level)
      factor[pixel * 3 + c] = f
      gloss[pixel * 3 + c] = Math.max(0, photo[c] - avatar[c] * f - (glint ? glint.power[c] * shine : 0)) / Math.max(0.2 * share, through) + black[c]
    }
    weight[pixel] = smoothstep(0.25, 0.9, share) ** 2 + 1e-4
    all += weight[pixel]
  })
  if (all < 1) return null

  // --- lay it out around the ball ---
  // between the pixels, and beyond the edges of the lids, what lies near counts
  const layers = [0.45, 1.6, 5].map((sigma, k) => ({ ...spread(raster, [factor, gloss], weight, sigma), trust: [1, 0.02, 2e-4][k] }))
  const width = Math.round(clamp(2 * pixels * DENSITY, SIZES[0], SIZES[1]))
  const height = Math.round(width * EYE_CHART)
  const data = new Uint8ClampedArray(width * height * 2 * 4).fill(255)
  const sums = new Float64Array(7)
  for (let v = 0; v < height; v++)
    for (let u = 0; u < width; u++) {
      let dx = ((u + 0.5) / width) * 2 - 1
      let dy = (((v + 0.5) / height) * 2 - 1) * EYE_CHART
      const off = Math.hypot(dx, dy)
      if (off > 0.97) [dx, dy] = [(dx * 0.97) / off, (dy * 0.97) / off]
      const d = rotate(headTurn, [dx, dy, Math.sqrt(1 - dx * dx - dy * dy)])
      const out = eye.radius * (1 + corneaAt(d[0] * sight[0] + d[1] * sight[1] + d[2] * sight[2]))
      const [x, y] = inPhoto(eye.centre.map((c, k) => c + d[k] * out) as Vec3)
      sums.fill(0)
      for (const { map, trust } of layers) gather(map, raster, (x - raster.x0) / raster.step - 0.5, (y - raster.y0) / raster.step - 0.5, trust, sums)
      for (let c = 0; c < 3; c++) {
        const [f, g] = [sums[c] / sums[6], sums[3 + c] / sums[6]]
        data[(v * width + u) * 4 + c] = 255 * Math.sqrt(lerp(1, f, known) / EYE_LIGHT) + 0.5
        data[((v + height) * width + u) * 4 + c] = 255 * Math.sqrt(Math.min(1, (g * known) / EYE_GLOSS)) + 0.5
      }
    }
  return { width, height: height * 2, data }
}

/** Blurs both maps with their weights: six channels and the weight itself. */
function spread({ width, height }: EyeRaster, maps: Float64Array[], weight: Float64Array, sigma: number): { map: Float64Array } {
  const reach = Math.ceil(3 * sigma)
  const kernel = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-0.5 * ((i - reach) / sigma) ** 2))
  const rows = new Float64Array(width * height * 7)
  const map = new Float64Array(rows.length)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let k = Math.max(-reach, -x); k <= Math.min(reach, width - 1 - x); k++) {
        const from = y * width + x + k
        const w = kernel[k + reach] * weight[from]
        const to = (y * width + x) * 7
        for (let c = 0; c < 6; c++) rows[to + c] += w * maps[c < 3 ? 0 : 1][from * 3 + (c % 3)]
        rows[to + 6] += w
      }
  for (let y = 0; y < height; y++)
    for (let k = Math.max(-reach, -y); k <= Math.min(reach, height - 1 - y); k++)
      for (let i = 0; i < width * 7; i++) map[y * width * 7 + i] += kernel[k + reach] * rows[(y + k) * width * 7 + i]
  return { map }
}

/** Adds what lies at a place between the pixels of a blurred map. */
function gather(map: Float64Array, { width, height }: EyeRaster, x: number, y: number, trust: number, sums: Float64Array): void {
  const [cx, cy] = [clamp(x, 0, width - 1.001), clamp(y, 0, height - 1.001)]
  const [i, j] = [Math.floor(cx), Math.floor(cy)]
  const [fx, fy] = [cx - i, cy - j]
  for (const [k, w] of [[0, (1 - fx) * (1 - fy)], [1, fx * (1 - fy)], [width, (1 - fx) * fy], [width + 1, fx * fy]]) for (let c = 0; c < 7; c++) sums[c] += trust * w * map[(j * width + i + k) * 7 + c]
}
