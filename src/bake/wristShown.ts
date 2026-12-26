/** What the photo shows on a forearm that is laid out flat. */
import { least, shade } from './light'
import { CLOTH, OTHER, SKIN, type Shot } from './shot'
import { AROUND, CELL, facesOf, placeTube, type Tube } from './wristTube'
import type { Band, Shown } from './wristFind'
import { linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { projectPoints, renderDepth, type PhotoCamera } from '@/core/raster'

/** Longer side in pixels of the picture that tells which parts of the body are in front of the arm. */
const WINDOW = 360
/** Skin folds at the wrist, so only what lies clearly further in front hides it. */
const SLACK = 0.011

export interface Seen extends Shown {
  /** Places of the cells in camera space, and where they face. */
  places: Float32Array
  faces: Float32Array
}

/** Whether another part of the body lies in front of a point in camera space. Clothes do not count: arms often sink into them. */
function hiddenBy(points: Float32Array, triangles: ArrayLike<number>, camera: PhotoCamera, places: Float32Array): (x: number, y: number, z: number) => boolean {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < places.length; i += 3) {
    if (!(places[i + 2] < -0.05)) continue
    const [x, y] = [places[i] / -places[i + 2], places[i + 1] / places[i + 2]]
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  const focal = WINDOW / Math.max(1e-4, x1 - x0, y1 - y0)
  const small: PhotoCamera = { width: Math.ceil((x1 - x0) * focal) + 2, height: Math.ceil((y1 - y0) * focal) + 2, focal, cx: 1 - x0 * focal, cy: 1 - y0 * focal }
  if (!(small.width > 2 && small.width < 2 * WINDOW && small.height < 2 * WINDOW) || camera.focal <= 0) return () => true
  const { inverse } = renderDepth(projectPoints(small, points), triangles, small.width, small.height)
  return (x, y, z) => {
    const [i, j] = [Math.floor(small.cx + (small.focal * x) / -z), Math.floor(small.cy + (small.focal * y) / z)]
    const front = inverse.data[Math.min(small.height - 1, Math.max(0, j)) * small.width + Math.min(small.width - 1, Math.max(0, i))]
    return front > 0 && -z - 1 / front > SLACK
  }
}

/** Reads the photo on every cell of the tube. `points` and `triangles` are the skin in camera space. */
export function seenOn(tube: Tube, shot: Shot, light: ArrayLike<number>, points: Float32Array, triangles: ArrayLike<number>): Seen {
  const places = placeTube(tube, points)
  const faces = facesOf(places)
  const n = tube.radius.length
  const [colors, seen, skin, things, other] = [new Float32Array(n * 3), new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)]
  const hidden = hiddenBy(points, triangles, shot.camera, places)
  const [at, rgb, lit, material] = [new Float64Array(3), [0, 0, 0], [0, 0, 0], new Float32Array(4)]
  const weakest = least(light)
  const { width, height } = shot.image
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [places[i * 3], places[i * 3 + 1], places[i * 3 + 2]]
    const [a, b, c] = [faces[i * 3], faces[i * 3 + 1], faces[i * 3 + 2]]
    if (!(z < -0.05) || Number.isNaN(a + b + c)) continue
    const facing = -(a * x + b * y + c * z) / Math.hypot(x, y, z)
    if (facing < 0.2 || hidden(x, y, z)) continue
    shot.place(x, y, z, at)
    if (at[0] < 2 || at[1] < 2 || at[0] > width - 2 || at[1] > height - 2) continue
    shot.material(at[0], at[1], material)
    const person = material[0] + material[SKIN] + material[CLOTH] + material[OTHER]
    // beside a slim arm the photo shows the wall behind it
    const sure = smoothstep(0.35, 0.65, person) * smoothstep(0.2, 0.4, facing)
    if (sure < 0.05) continue
    shot.color(at[0], at[1], rgb)
    shade(light, a, b, c, lit)
    for (let k = 0; k < 3; k++) colors[i * 3 + k] = Math.max(0, rgb[k]) / Math.max(weakest, lit[k])
    seen[i] = sure
    skin[i] = material[SKIN] / person
    other[i] = material[OTHER] / person
    things[i] = (material[CLOTH] + material[OTHER]) / person
  }
  return { places, faces, colors, seen, skin, things, other }
}

/** Side of the squares in which the picture beside an arm is looked at, and how far beside it, in metres. */
const SQUARE = 0.0025
const ASIDE = 0.03
/** Least share of cloth in a band that is only that, the most by which its colours (Lab) differ from the cloth beside the arm, and the least share that does not. */
const CLOTHLIKE = 0.5
const ONE = 8
const SAME = 0.7

/**
 * Whether a band is no bracelet but the cloth beside the arm: where the arm of the body lies a little beside that of the photo, trousers
 * show between forearm and hand. The networks call it cloth, and right beside the arm it goes on in the same colours.
 */
export function onlyCloth({ places, seen, things, other }: Seen, { top, bottom }: Pick<Band, 'top' | 'bottom'>, shot: Pick<Shot, 'camera' | 'image' | 'place' | 'material' | 'color'>): boolean {
  const { width, height } = shot.image
  const [at, rgb, material] = [new Float64Array(3), [0, 0, 0], new Float32Array(4)]
  let [near, count] = [0, 0]
  for (let i = 2; i < places.length; i += 3 * 31) if (places[i] < -0.05) [near, count] = [near - places[i], count + 1]
  if (!count) return false
  const pixels = (metres: number) => (metres * shot.camera.focal * count) / near
  const side = Math.max(1, pixels(SQUARE))
  const key = (x: number, y: number) => Math.floor(y / side) * 100003 + Math.floor(x / side)
  const labAt = (x: number, y: number) => {
    shot.color(x, y, rgb)
    return linearToLab(rgb[0], rgb[1], rgb[2])
  }
  const arm = new Set<number>()
  const own: number[][] = []
  let [cloth, x0, y0, x1, y1] = [0, Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < seen.length; i++) {
    const [x, y] = [i % AROUND, Math.floor(i / AROUND)]
    if (!(places[i * 3 + 2] < -0.05)) continue
    shot.place(places[i * 3], places[i * 3 + 1], places[i * 3 + 2], at)
    for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) arm.add(key(at[0] + u * side, at[1] + v * side))
    if (!(y >= top[x] && y < bottom[x]) || seen[i] < 0.5) continue
    cloth += things[i] - other[i]
    own.push(labAt(at[0], at[1]))
    ;[x0, y0, x1, y1] = [Math.min(x0, at[0]), Math.min(y0, at[1]), Math.max(x1, at[0]), Math.max(y1, at[1])]
  }
  if (own.length < 40 * (0.001 / CELL) || cloth < CLOTHLIKE * own.length) return false
  const beside: number[][] = []
  const reach = pixels(ASIDE)
  for (let y = Math.max(1, y0 - reach); y < Math.min(height - 1, y1 + reach); y += side)
    for (let x = Math.max(1, x0 - reach); x < Math.min(width - 1, x1 + reach); x += side) {
      if (arm.has(key(x, y))) continue
      shot.material(x, y, material)
      if (material[CLOTH] > 0.6) beside.push(labAt(x, y))
    }
  if (beside.length < 30) return false
  const step = Math.max(1, Math.floor(own.length / 400))
  const some = own.filter((_, k) => k % step === 0)
  return some.filter((a) => beside.some((b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < ONE)).length > SAME * some.length
}
