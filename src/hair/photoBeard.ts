/**
 * Finds a beard in the photo by comparing the lower face with the cheeks and the nose, and grows it in its own
 * colour. Shade also darkens a face, but it keeps the red of the skin; a beard mostly does not. When in doubt
 * nothing is grown: light stubble stays in the skin texture.
 */
import type { Strands } from '@/avatar/types'
import { byteToLinear, linearToLab, percentile } from '@/core/image'
import { clamp, lerp, smoothstep } from '@/core/linalg'
import type { Vec3 } from '@/core/vec'
import { growBeard } from './beard'
import { Face, type BeardPlace } from './face'
import { BodyField } from './field'
import type { Scene } from './fromPhoto'
import { headNormals, random } from './scalp'

interface Spot {
  vertex: number
  place: BeardPlace
  rgb: Vec3
  light: number
  red: number
}

export function beardFromPhoto(scene: Scene, seed: number): Strands | null {
  const { scalp, input } = scene
  const { view, camera } = input.head
  const face = new Face(scalp)
  const marks = input.model.faceLandmarks(scalp.average)
  const normals = headNormals(input.posed, scalp.triangles)
  const size = view.size
  const reference: Spot[] = []
  const spots: Spot[] = []
  for (const vertex of new Set(scalp.triangles)) {
    const [x, y, z] = [input.posed[vertex * 3], input.posed[vertex * 3 + 1], input.posed[vertex * 3 + 2]]
    const u = camera.cx - (camera.focal * x) / z
    const w = camera.cy + (camera.focal * y) / z
    if (!(u > 8 && w > 8 && u < size - 8 && w < size - 8)) continue
    const facing = -(normals[vertex * 3] * x + normals[vertex * 3 + 1] * y + normals[vertex * 3 + 2] * z) / Math.hypot(x, y, z)
    const i = Math.floor(w) * size + Math.floor(u)
    const skin = view.classes.faceSkin.data[i] + view.classes.bodySkin.data[i] + 0.5 * view.classes.hair.data[i]
    if (facing < 0.3 || skin < 0.6) continue
    const rgb: Vec3 = [0, 0, 0]
    for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) for (let c = 0; c < 3; c++) rgb[c] += byteToLinear(view.image.data[(i + dy * size + dx) * 4 + c]) / 25
    const p: Vec3 = [scalp.average[vertex * 3], scalp.average[vertex * 3 + 1], scalp.average[vertex * 3 + 2]]
    const spot: Spot = { vertex, place: { ...face.beard(p) }, rgb, light: 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2], red: linearToLab(rgb[0], rgb[1], rgb[2])[1] }
    if (p[1] > marks[2 * 3 + 1] && p[1] < marks[159 * 3 + 1] - 0.012 && p[2] > marks[454 * 3 + 2] + 0.03) reference.push(spot)
    else spots.push(spot)
  }
  if (reference.length < 60) return null
  const middle = (list: number[]) => percentile(list, 0.5)
  const [light, red] = [middle(reference.map((s) => s.light)), middle(reference.map((s) => s.red))]
  const looks = (l: number, r: number) => Math.max(smoothstep(-0.36, -0.22, -l / light), smoothstep(5, 9, red - r) * smoothstep(-0.65, -0.5, -l / light))
  const part = (name: keyof BeardPlace) => {
    const list = spots.filter((s) => s.place[name] > 0.7)
    return list.length < 12 ? null : { light: middle(list.map((s) => s.light)), red: middle(list.map((s) => s.red)) }
  }
  const [lip, chin] = [part('moustache'), part('chin')]
  const onLip = lip ? looks(lip.light, lip.red) : 0
  const onChin = chin ? looks(chin.light, chin.red) : 0
  if (onLip < 0.45 && !(onChin > 0.7 && chin && red - chin.red > 7)) return null

  const dark = Math.min(chin ? chin.light / light : 1, lip ? lip.light / light + 0.1 : 1)
  const full = smoothstep(-0.45, -0.2, -dark)

  const seen = new Map<number, number>()
  for (const s of spots) if (s.place.moustache + s.place.chin + s.place.cheeks + s.place.neck > 0.05) seen.set(s.vertex, looks(s.light, s.red))
  const cells = [...seen].map(([v, k]) => ({ x: scalp.average[v * 3], y: scalp.average[v * 3 + 1], z: scalp.average[v * 3 + 2], k }))
  const where = (_: Vec3, p: Vec3) => {
    // where the photo shows nothing the beard fades out
    let sum = 0.01 * onChin
    let weight = 0.02
    let own = 0
    for (const c of cells) {
      // the far side of a turned face mirrors the near side
      const w = Math.exp(-((Math.abs(c.x) - Math.abs(p[0])) ** 2 + (c.y - p[1]) ** 2 + (c.z - p[2]) ** 2) / 0.00003) * (c.x * p[0] < 0 ? 0.1 : 1)
      sum += w * c.k
      weight += w
      if (c.x * p[0] >= 0) own += w
    }
    // the skin of the far side was not photographed, so a thick beard would stand on bare skin there
    return smoothstep(0.3, 0.75, sum / weight) * lerp(0.6, 1, full) * lerp(0.3, 1, smoothstep(0.1, 0.8, own / weight))
  }
  const rest = BodyField.build(input.model, input.rest, { below: 0.4, step: 0.006 })
  // the skin already shows the beard, the hairs only give it depth and an outline
  const length = lerp(0.002, 0.0068, full)
  const beard = growBeard(scalp, face, input.rest, rest, {
    parts: { moustache: onLip, chin: 1, cheeks: 1, neck: 0.8 },
    lengths: { moustache: Math.min(length, 0.009), chin: length * 1.25, cheeks: length * 0.8, neck: length * 0.5 },
    count: Math.round(lerp(8000, 14000, full)),
    curl: 0.3 + 0.4 * full,
    radius: 0.00006,
    stand: 0.6,
  }, seed + 11, where)
  if (!beard) return null

  // colours of the darker pixels, since the camera mixes hair and skin
  const hair = spots.filter((s) => (seen.get(s.vertex) ?? 0) > 0.6).sort((a, b) => a.light - b.light)
  const rand = random(seed + 3)
  const byVertex = new Map(spots.map((s) => [s.vertex, s]))
  for (let s = 0; s < beard.count; s++) {
    const any = hair[Math.floor((0.1 + 0.6 * rand()) * hair.length)] ?? reference[0]
    const own = byVertex.get(beard.roots[s * 3])
    const k = own && (seen.get(own.vertex) ?? 0) > 0.6 ? 0.6 : 0
    for (let i = 0; i < beard.points; i++) {
      for (let c = 0; c < 3; c++) {
        const v = any.rgb[c] * (1 - k) + (own?.rgb[c] ?? 0) * k
        beard.colors[(s * beard.points + i) * 3 + c] = Math.round(255 * clamp(v * (0.75 + (0.35 * i) / beard.points), 0.004, 1))
      }
    }
  }
  return beard
}
