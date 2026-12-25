/**
 * Finds a beard in the photo by comparing the lower face with the cheeks and the nose, and grows it in its own
 * colour. Shade also darkens a face, but it keeps the red of the skin; a beard mostly does not. When in doubt
 * nothing is grown: light stubble stays in the skin texture.
 */
import type { Strands } from '@/avatar/types'
import { BONE } from '@/body/skeleton'
import { byteToLinear, linearToLab, percentile } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { growBeard } from './beard'
import { paintBeard } from './beardColor'
import { Face, type BeardPlace } from './face'
import { BodyField } from './field'
import { lightAt } from './photoColor'
import type { Scene } from './fromPhoto'
import { headNormals, random } from './scalp'
import { joinStrands, orderStrands, shorten } from './strands'

interface Spot {
  vertex: number
  place: BeardPlace
  rgb: Vec3
  light: number
  red: number
  own: Look
  /** The other cheek shows the same place much better. */
  far: boolean
}

/** A colour without the light of the photo: its brightness, and how colourful it is for that. */
export interface Look {
  light: number
  vivid: number
}

const look = (r: number, g: number, b: number): Look => {
  const light = Math.max(1e-4, 0.2126 * r + 0.7152 * g + 0.0722 * b)
  const [, a, yellow] = linearToLab(r, g, b)
  return { light, vivid: (a + yellow) / Math.cbrt(light) }
}

/**
 * How certainly there is a beard on a chin, whatever the lip shows: many people let it grow on the chin alone, and hardly on
 * the lip. The darkest quarter of the chin counts, because the skin below the lip mostly is bare. On beards it was at most
 * 0.37 times as bright as the cheeks and mostly without colour, on bare chins at least 0.45 times, and in shade skin gets
 * more colourful, not less.
 */
export function beardOnChin(chin: readonly Look[], cheeks: Look): number {
  if (chin.length < 12) return 0
  const { light, vivid } = quarter(chin)
  return smoothstep(-0.42, -0.25, -(light / cheeks.light + 0.25 * clamp(vivid / Math.max(1, cheeks.vivid) - 1, -1, 0.3)))
}

/**
 * Some beards only follow the edge of the jaw and leave the front of the chin bare. They are dark and have lost the colour of
 * skin below the chin and on both halves of the jaw, above its edge, where the chin throws no shade: beards had at most 0.54
 * times the colour of the cheeks there, shade and hair beside a bare jaw at least 0.75 times.
 */
export function beardAlongJaw(halves: readonly (readonly Look[])[], chin: readonly Look[], cheeks: Look): number {
  const seen = halves.filter((half) => half.length >= 12)
  if (!seen.length || chin.length < 12) return 0
  return Math.min(...[...seen, chin].map((list) => {
    const { light, vivid } = quarter(list)
    return smoothstep(-0.42, -0.3, -light / cheeks.light) * smoothstep(-0.72, -0.58, -vivid / Math.max(1, cheeks.vivid))
  }))
}

/** Metres above the lowest point of the chin. What lies deeper is in its shade, whoever it is, and that is as dark as a beard. */
const EDGE = 0.004

/** The middle of the darkest quarter. */
function quarter(list: readonly Look[]): Look {
  const dark = [...list].sort((a, b) => a.light - b.light).slice(0, Math.ceil(list.length / 4))
  return { light: percentile(dark.map((c) => c.light), 0.5), vivid: percentile(dark.map((c) => c.vivid), 0.5) }
}

export function beardFromPhoto(scene: Scene, seed: number): Strands | null {
  const { scalp, input } = scene
  const { view, camera } = input.head
  const face = new Face(scalp)
  const marks = input.model.faceLandmarks(scalp.average)
  const normals = headNormals(input.posed, scalp.triangles)
  const size = view.size
  const { axes: [side], shift } = scene.head
  /** How much the same place on the other half of the head faces the camera. */
  const mirrored = (vertex: number): number => {
    const at = (list: ArrayLike<number>, from: ArrayLike<number>) => {
      const v = [0, 1, 2].map((c) => list[vertex * 3 + c] - from[c])
      const across = v[0] * side[0] + v[1] * side[1] + v[2] * side[2]
      return v.map((k, c) => k - 2 * across * side[c] + from[c])
    }
    const [n, p] = [at(normals, [0, 0, 0]), at(input.posed, shift)]
    return -(n[0] * p[0] + n[1] * p[1] + n[2] * p[2]) / Math.hypot(p[0], p[1], p[2])
  }
  const ahead = (vertex: number): number => {
    const [n, p] = [normals, input.posed].map((of) => of.subarray(vertex * 3, vertex * 3 + 3))
    return -(n[0] * p[0] + n[1] * p[1] + n[2] * p[2]) / Math.hypot(p[0], p[1], p[2])
  }
  /** What the photo shows at the far cheek of a turned head lies partly before it and tells little about its beard. */
  const farther = (vertex: number): boolean => mirrored(vertex) > ahead(vertex) + 0.2
  const reference: Spot[] = []
  const spots: Spot[] = []
  // hardly any light means hardly any colour, and dividing by it would make one up
  const weakest = input.light ? 0.3 * 0.282095 * (0.2126 * input.light[0] + 0.7152 * input.light[1] + 0.0722 * input.light[2]) : 1
  for (const vertex of new Set(scalp.triangles)) {
    const [x, y, z] = [input.posed[vertex * 3], input.posed[vertex * 3 + 1], input.posed[vertex * 3 + 2]]
    const u = camera.cx - (camera.focal * x) / z
    const w = camera.cy + (camera.focal * y) / z
    if (!(u > 8 && w > 8 && u < size - 8 && w < size - 8)) continue
    const facing = ahead(vertex)
    const i = Math.floor(w) * size + Math.floor(u)
    const skin = view.classes.faceSkin.data[i] + view.classes.bodySkin.data[i] + (scalp.average[vertex * 3 + 1] < marks[2 * 3 + 1] ? 1 : 0.5) * view.classes.hair.data[i]
    if (facing < 0.3 || skin < 0.6) continue
    const rgb: Vec3 = [0, 0, 0]
    for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) for (let c = 0; c < 3; c++) rgb[c] += byteToLinear(view.image.data[(i + dy * size + dx) * 4 + c]) / 25
    const p: Vec3 = [scalp.average[vertex * 3], scalp.average[vertex * 3 + 1], scalp.average[vertex * 3 + 2]]
    const lit = input.light ? lightAt(input.light, normals[vertex * 3], normals[vertex * 3 + 1], normals[vertex * 3 + 2]) : [1, 1, 1]
    const [r, g, b] = rgb.map((v, c) => v / Math.max(weakest, lit[c]))
    const spot: Spot = { vertex, place: { ...face.beard(p) }, rgb, light: 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2], red: linearToLab(rgb[0], rgb[1], rgb[2])[1], own: look(r, g, b), far: facing < 0.6 && farther(vertex) }
    if (p[1] > marks[2 * 3 + 1] && p[1] < marks[159 * 3 + 1] - 0.012 && p[2] > marks[454 * 3 + 2] + 0.03) reference.push(spot)
    else spots.push(spot)
  }
  if (reference.length < 60) return null
  const middle = (list: number[]) => percentile(list, 0.5)
  const [light, red] = [middle(reference.map((s) => s.light)), middle(reference.map((s) => s.red))]
  const typical = (list: Look[]): Look => ({ light: middle(list.map((c) => c.light)), vivid: middle(list.map((c) => c.vivid)) })
  const [cheeks, shown] = [typical(reference.map((s) => s.own)), typical(reference.map((s) => look(...s.rgb)))]
  const looks = (l: number, r: number) => Math.max(smoothstep(-0.36, -0.22, -l / light), smoothstep(5, 9, red - r) * smoothstep(-0.65, -0.5, -l / light))
  const part = (name: keyof BeardPlace) => {
    const list = spots.filter((s) => s.place[name] > 0.7)
    return list.length < 12 ? null : { light: middle(list.map((s) => s.light)), red: middle(list.map((s) => s.red)) }
  }
  const [lip, chin] = [part('moustache'), part('chin')]
  const [above, below] = (['moustache', 'chin'] as const).map((name) => spots.filter((s) => s.place[name] > 0.7).map((s) => s.own))
  const front = spots.filter((s) => s.place.chin > 0.7 && scalp.average[s.vertex * 3 + 1] > marks[152 * 3 + 1] + EDGE).map((s) => s.own)
  const jaw = [1, -1].map((half) => spots.filter((s) => {
    const above = scalp.average[s.vertex * 3 + 1] - marks[152 * 3 + 1]
    return s.place.cheeks > 0.6 && scalp.average[s.vertex * 3] * half > 0 && above > EDGE && above < 0.03
  }).map((s) => s.own))
  const sure = Math.max(beardOnChin(front, cheeks), beardAlongJaw(jaw, below, cheeks))
  // where it gets thin, skin shines through: darker than the cheeks and with less colour
  const thin = (c: Look, bare: Look) => sure * smoothstep(-0.85, -0.6, -c.light / bare.light) * smoothstep(-0.95, -0.7, -c.vivid / Math.max(1, bare.vivid))
  const onLip = lip ? Math.max(looks(lip.light, lip.red), thin(typical(above), cheeks)) : 0
  const onChin = Math.max(chin ? looks(chin.light, chin.red) : 0, sure)
  if (onLip < 0.45 && sure < 0.45 && !(onChin > 0.7 && chin && red - chin.red > 7)) return null

  const dark = Math.min(chin ? chin.light / light : 1, lip ? lip.light / light + 0.1 : 1, sure > 0.45 ? quarter(below).light / cheeks.light : 1)
  const full = smoothstep(-0.45, -0.2, -dark)

  // where the sun shines on a full beard it is only a little darker than the cheeks
  const hairy = (l: number, r: number) => Math.max(looks(l, r), 0.8 * full * smoothstep(-0.68, -0.42, -l / light))
  const seen = new Map<number, number>()
  // on the far cheek of a turned head shade and the outline look like hair, so it follows the near one
  for (const s of spots) if (!s.far && s.place.moustache + s.place.chin + s.place.cheeks + s.place.neck > 0.05) seen.set(s.vertex, Math.max(hairy(s.light, s.red), thin(s.own, cheeks)))
  const cells = [...seen].map(([v, k]) => ({ x: scalp.average[v * 3], y: scalp.average[v * 3 + 1], z: scalp.average[v * 3 + 2], k }))
  const where = (_: Vec3, p: Vec3) => {
    // where the photo shows nothing the beard fades out, and nobody expects one on the throat
    let sum = 0.01 * onChin * smoothstep(-0.014, 0, p[1] - marks[152 * 3 + 1])
    let weight = 0.02
    // shade of the chin falls on one side of the throat, a beard grows on both
    const other = lerp(1.5, 0.3, smoothstep(-0.012, 0, p[1] - marks[152 * 3 + 1]))
    for (const c of cells) {
      // the far side of a turned face mirrors the near side, and so does its skin, see bake/twins.ts
      const w = Math.exp(-((Math.abs(c.x) - Math.abs(p[0])) ** 2 + (c.y - p[1]) ** 2 + (c.z - p[2]) ** 2) / 0.00003) * (c.x * p[0] < 0 ? other : 1)
      sum += w * c.k
      weight += w
    }
    // a full beard goes on where the light makes it bright, such as below the lip
    return smoothstep(lerp(0.18, 0.12, full), lerp(0.75, 0.6, full), sum / weight) * lerp(0.6, 1, full)
  }
  const rest = BodyField.build(input.model, input.rest, { below: 0.4, step: 0.006 })
  // the skin already shows the beard, the hairs only give it depth and an outline
  const length = lerp(0.002, 0.0068, full)
  const style = {
    parts: { moustache: onLip, chin: lerp(1, 0.75, full), cheeks: lerp(1, 0.6, full), neck: lerp(0.8, 0.5, full) },
    lengths: { moustache: Math.min(length * lerp(1, 1.35, full), 0.0095), chin: length * 1.1, cheeks: length * 0.8, neck: length * 0.5 },
    count: Math.round(lerp(8000, 20000, full)),
    curl: 0.3 + 0.4 * full,
    radius: lerp(0.00005, 0.00008, full),
    stand: 0.6,
  }
  const whole = growBeard(scalp, face, input.rest, rest, style, seed + 11, where)
  if (!whole) return null
  // the skin of the lip is bare in other light than that of the photo, so a full moustache has to cover it by itself. Hairs are
  // shared out by area, which leaves that small strip a fifteenth of them
  const more = onLip * full > 0.3 ? growBeard(scalp, face, input.rest, rest, { ...style, parts: { moustache: onLip, chin: 0, cheeks: 0, neck: 0 }, count: Math.round(MOUSTACHE * full), curl: 0.2 }, seed + 12, where) : null
  const grown = more ? joinStrands([whole, more]) : whole

  const bearded = (r: number, g: number, b: number) => Math.max(hairy(0.2126 * r + 0.7152 * g + 0.0722 * b, linearToLab(r, g, b)[1]), thin(look(r, g, b), shown))
  // on the neck shade and the outline of the chin count as before: hair there is rare
  const beard = full > 0.3 ? cutToOutline(scene, grown, bearded, (v) => ahead(v) < 0.3 && scalp.average[v * 3 + 1] > marks[152 * 3 + 1] && farther(v)) : grown
  paintBeard(scene, beard, rest, full, (s) => Math.max(...[0, 1, 2].map((k) => seen.get(beard.roots[s * 3 + k]) ?? 0)), random(seed + 3))
  return beard
}

/** Hairs that a full moustache gets on top of its share. */
const MOUSTACHE = 4200

/** Metres that ends may pass the outline of the beard in the photo. */
const PAST = 0.0012

/** The outline of a beard is trimmed, so hairs end where the photo shows the neck or the background again. */
function cutToOutline({ input }: Scene, beard: Strands, bearded: (r: number, g: number, b: number) => number, hidden: (vertex: number) => boolean): Strands {
  const { view, camera } = input.head
  const { size, image } = view
  const m = input.matrices
  const h = BONE.head * 16
  const { positions, points } = beard
  const p: Vec3 = [0, 0, 0]
  let away = false
  const at = (i: number): number => {
    for (let r = 0; r < 3; r++) p[r] = m[h + r] * positions[i * 3] + m[h + 4 + r] * positions[i * 3 + 1] + m[h + 8 + r] * positions[i * 3 + 2] + m[h + 12 + r]
    const [u, v] = [Math.floor(camera.cx - (camera.focal * p[0]) / p[2]), Math.floor(camera.cy + (camera.focal * p[1]) / p[2])]
    if (u < 1 || v < 1 || u >= size - 1 || v >= size - 1) return 1
    const k = (v * size + u) * 4
    // against the background any colour can follow, so the outline of the person counts there
    if (view.matte.data[k / 4] < 0.4) return 0
    if (away) return 1
    return bearded(byteToLinear(image.data[k]), byteToLinear(image.data[k + 1]), byteToLinear(image.data[k + 2]))
  }
  const kept: number[] = []
  for (let s = 0; s < beard.count; s++) {
    const o = s * points
    away = hidden(beard.roots[s * 3])
    // the far cheek lies behind the outline of the near one, and its hairs only must not pass that
    const root = away ? 1 : at(o)
    if (root < 0.12) continue
    kept.push(s)
    if (root < 0.4) continue
    const step = Math.hypot(...[0, 1, 2].map((c) => positions[(o + 1) * 3 + c] - positions[o * 3 + c]))
    let bare = 0
    for (let i = 1; i < points; i++) {
      bare = at(o + i) < 0.3 ? bare + step : 0
      if (bare <= PAST) continue
      shorten(positions, points, Math.max(0.35, (i - bare / step + PAST / step / 2) / (points - 1)), o * 3)
      break
    }
  }
  return orderStrands(beard, kept)
}
