import { BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, MeshPhysicalNodeMaterial, Vector3, type Node, type Texture } from 'three/webgpu'
import { atan, cameraPosition, clamp, dot, float, fwidth, length, log2, max, mix, modelWorldMatrixInverse, normalize, normalLocal, positionLocal, reflect, refract, smoothstep, texture, transformNormalToView, uniform, varying, vec2, vec3, vec4 } from 'three/tsl'
import type { EyeSpec } from '@/avatar/spec'
import type { Glint, Scan } from '@/avatar/types'
import { DOME, DOME_AT, DOME_EDGE, EYE_CHART, EYE_GLOSS, EYE_LIGHT, IRIS, PUPIL } from '@/body/eyes'
import type { Rgba } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import type { LightUniforms } from './lightUniforms'
import { ScatterModel, warmShadow } from './ScatterModel'

/** Depth of the iris plane, seen from the centre of the ball. */
const IRIS_DEPTH = 0.862

/** Distance from the centre of the ball to its surface along the axis, at a given distance from the axis. */
function profile(r: number): number {
  const ball = Math.sqrt(Math.max(0, 1 - r * r))
  if (r >= DOME_EDGE + 0.05) return ball
  const dome = DOME_AT + Math.sqrt(Math.max(0, DOME * DOME - r * r))
  const t = Math.min(1, Math.max(0, (r - (DOME_EDGE - 0.05)) / 0.1))
  return dome + (ball - dome) * t * t * (3 - 2 * t)
}

/** An eyeball of radius 1 looking along +Z, dense over the iris and open at the back. */
export function eyeGeometry(rings = 40, segments = 64): BufferGeometry {
  const positions: number[] = [0, 0, profile(0)]
  const normals: number[] = [0, 0, 1]
  const index: number[] = []
  for (let i = 1; i <= rings; i++) {
    // two thirds of the rings cover the dome, the rest goes back to 110 degrees
    const s = i / rings
    const angle = s < 0.66 ? (s / 0.66) * 0.5 : 0.5 + ((s - 0.66) / 0.34) * 1.42
    const r = Math.sin(angle)
    const front = angle <= Math.PI / 2
    const z = front ? profile(r) : Math.cos(angle)
    const h = 1e-3
    const slope = front && r < 0.6 ? (profile(r + h) - profile(Math.max(0, r - h))) / (r - h > 0 ? 2 * h : r + h) : null
    for (let k = 0; k < segments; k++) {
      const a = (k / segments) * Math.PI * 2
      positions.push(Math.cos(a) * r, Math.sin(a) * r, z)
      const n: Vec3 = slope === null ? [Math.cos(a) * r, Math.sin(a) * r, Math.cos(angle)] : [-slope * Math.cos(a), -slope * Math.sin(a), 1]
      const l = Math.hypot(...n)
      normals.push(n[0] / l, n[1] / l, n[2] / l)
      const at = 1 + (i - 1) * segments + k
      const next = 1 + (i - 1) * segments + ((k + 1) % segments)
      if (i === 1) index.push(0, at, next)
      else index.push(at - segments, at, next, at - segments, next, next - segments)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array((positions.length / 3) * 2), 2))
  geometry.setIndex(index)
  return geometry
}

const DEFAULT_IRIS = new Color('#5b3d26')
/** Radius of an eyeball, and the smallest and largest reflection on it, in millimetres and square millimetres. */
const BALL = 15
const SPOTS = [0.5, 9]
/** The cornea is a magnifying glass: pupils are smaller than they look. And the widest one. */
const SHRUNK = 0.914
const WIDEST = 0.62
/** The sparkle that shows reflections as they were in the photo. */
const NATURAL = 0.7
/** What eyes mirror of the main light in other light: how much lower than it hangs, below usual lids and below low ones, how bright, and the cosine of its size. */
const SPARK = { height: 0.62, lowest: 0.12, bright: 0.75, size: 0.972 }
/** How much of what the wet eye mirrors lies over the iris, and how much its own surface shines. More is a grey veil that turns brown eyes pale. */
const CLEAR = 0.12
const DULL = 0.03
/** Fibres, crypts and the dark ring take light from the iris. This gives it back, so that all of it together has the colour that was asked for. */
const AVERAGE = 1.78

/** The light of the photo on an eye, or an even one. */
function lookTexture(look: Rgba | null): DataTexture {
  const out = look ? new DataTexture(look.data, look.width, look.height) : new DataTexture(new Uint8Array([128, 128, 128, 255, 0, 0, 0, 255]), 1, 2)
  out.minFilter = out.magFilter = LinearFilter
  out.needsUpdate = true
  return out
}

/**
 * One surface that draws the whole eye: the view ray is bent at the cornea and carried on to the iris, which
 * lies behind it, so the iris shifts and swells as in life without any transparent layer. A wet coat on the
 * outer surface carries the reflections. Limbus, pupil and caustic follow charbaby's iris shader.
 */
export class EyeMaterial extends MeshPhysicalNodeMaterial {
  private readonly u = {
    iris: uniform(DEFAULT_IRIS.clone()),
    rim: uniform(new Color('#2a1a10')),
    white: uniform(new Color(0.56, 0.52, 0.49)),
    brightness: uniform(0.5),
    pupil: uniform(PUPIL),
    catchlight: uniform(0.7),
    /** 1 for the left eye, -1 for the right: where the inner corner is. */
    side: uniform(1),
    /** The head's own directions to the side and up, seen from the turned ball. They keep the corners of the eye and the light on it in place. */
    across: uniform(new Vector3(1, 0, 0)),
    up: uniform(new Vector3(0, 1, 0)),
    /** Whether the photo tells how its light lies on this eye, and half a row of that picture. */
    looked: uniform(0),
    row: uniform(0.5),
    /** What other light than that of the photo leaves to an eye behind such lids and lashes, against usual ones. */
    hooded: uniform(1),
    /** In the light of the photo: how much of it reaches the eye, and what shines on the cornea: where from, how large, in which colour. */
    shade: uniform(new Color(0.52, 0.46, 0.42)),
    lamp: uniform(new Vector3(0, 0.45, 0.9)),
    lampSize: uniform(0.985),
    lampColor: uniform(new Color(0, 0, 0)),
  }
  private readonly look: { value: Texture }
  private readonly iris: { color: Color; rim: Color; pupil: number } = { color: DEFAULT_IRIS.clone(), rim: new Color('#2a1a10'), pupil: PUPIL }

  constructor(detail: Texture, light: LightUniforms, side: 1 | -1) {
    super()
    this.name = 'Eye'
    const { u } = this
    u.side.value = side
    const p = varying(positionLocal)
    const n = normalize(varying(normalLocal))
    const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz
    const v = normalize(eye.sub(p))
    const ray = refract(v.negate(), n, float(1 / 1.336))
    const travel = max(p.z.sub(IRIS_DEPTH), 0).div(max(ray.z.negate(), 0.2))
    const hit = p.xy.add(ray.xy.mul(travel))
    const r = length(hit).div(IRIS)
    const surface = length(p.xy).div(IRIS)
    const inIris = float(1).sub(smoothstep(0.955, 1.06, surface)).mul(smoothstep(0, 0.2, p.z))

    // --- iris ---
    const pupil = u.pupil.mul(SHRUNK)
    const along = clamp(r.sub(pupil).div(float(1).sub(pupil)), 0, 1)
    const around = atan(hit.y, hit.x).div(Math.PI * 2).add(0.5)
    // the seam of the polar map would confuse the choice of mip level, so it is worked out from the plane
    const pixel = length(fwidth(p.xy))
    const d = texture(detail, vec2(around, along.mul(0.94).add(0.03))).level(log2(max(pixel.mul(330), 1)))
    const fibre = d.r
    const body = mix(u.iris, u.rim, smoothstep(0.55, 1, along).mul(0.75))
    // lighter and warmer around the pupil, streaked by fibres
    const ringed = mix(body, body.mul(vec3(1.35, 1.12, 0.85)), float(1).sub(smoothstep(0.05, 0.42, along)).mul(0.55))
    const fibres = ringed.mul(fibre.mul(1.25).add(0.3)).mul(d.g.mul(0.5).add(0.62))
    const limbus = smoothstep(0.8, 1.02, r)
    const irisColor = fibres.mul(float(1).sub(limbus.mul(0.72))).mul(u.brightness.mul(0.8).add(0.3)).mul(AVERAGE)
    const hole = smoothstep(pupil.sub(0.035), pupil.add(0.045), r.add(fibre.sub(0.5).mul(0.03)))
    const irisLit = mix(vec3(0.004, 0.0035, 0.003), irisColor, hole)

    // --- the light of the photo, fixed to the head ---
    const towards = normalize(p)
    const [headX, headY] = [dot(towards, u.across), dot(towards, u.up)]
    const at = vec2(headX.mul(0.5).add(0.5), clamp(headY.mul(0.5 / EYE_CHART).add(0.5), u.row, float(1).sub(u.row)).mul(0.5))
    const look = texture(lookTexture(null), at)
    this.look = look as unknown as { value: Texture }
    const passed = look.rgb.mul(look.rgb).mul(EYE_LIGHT)
    const second = look.sample(at.add(vec2(0, 0.5))).rgb
    const mirrors = second.mul(second).mul(EYE_GLOSS)
    // where it is known, the corners need no shade of their own
    const plain = light.photo.mul(u.looked)

    // --- white ---
    const inner = headX.mul(u.side).negate()
    const corner = smoothstep(0.5, 0.8, inner).mul(float(1).sub(plain))
    const outerCorner = smoothstep(0.35, 0.9, inner.negate()).mul(float(1).sub(plain))
    const veins = texture(detail, clamp(p.xy.mul(0.5).add(0.5), 0.01, 0.99)).level(log2(max(pixel.mul(256), 1))).a
    const blue = float(1).sub(smoothstep(1, 1.5, surface))
    const flesh = vec3(0.62, 0.27, 0.23)
    let white: Node<'vec3'> = u.white.mul(u.brightness.mul(0.36).add(0.82))
    white = mix(white, white.mul(vec3(0.86, 0.93, 1.02)), blue.mul(0.6))
    white = mix(white, vec3(0.6, 0.16, 0.12), veins.mul(0.34).mul(smoothstep(0.9, 1.9, surface)))
    white = mix(white, white.mul(vec3(0.8, 0.62, 0.55)), outerCorner.mul(0.7))
    white = mix(white, flesh, corner.mul(0.75))
    this.colorNode = vec4(mix(white, irisLit, inIris).mul(mix(vec3(u.hooded), passed.mul(u.shade), light.photo)), 1)

    // --- shape and gloss ---
    // the iris is a shallow bowl, so its far side catches the light that the cornea focuses
    const bowl = normalize(vec3(hit.div(IRIS).mul(-0.62).add(vec2(d.b.sub(0.5).mul(0.25))), 1))
    this.normalNode = transformNormalToView(normalize(mix(n, bowl, inIris)))
    this.clearcoatNormalNode = transformNormalToView(n)
    this.roughnessNode = mix(float(0.42), float(0.55), inIris)
    this.specularIntensityNode = mix(float(0.35), float(DULL), inIris).mul(float(1).sub(light.photo))
    // colours measured in the photo hold what the wet eye mirrors, except for the lamps
    // and whoever stands before a camera looks into the darker half of a room, which leaves irises clear
    this.clearcoatNode = u.catchlight.mul(1.1).clamp(0, 1).mul(mix(float(1), float(CLEAR), inIris)).mul(float(1).sub(light.photo))
    this.clearcoatRoughnessNode = mix(float(0.09), float(0.025), smoothstep(1.35, 0.95, surface))
    // light scatters in the eyeball and glows a little through the iris
    const glow = irisLit.mul(inIris).mul(light.keyStrength.min(1.5)).mul(0.05).mul(float(1).sub(light.photo))
    // the light of the photo has no lamps to be mirrored, so their reflection in the cornea is drawn
    const reflex = (towards: Node<'vec3'>, size: Node<'float'>) => {
      const lamp = normalize(modelWorldMatrixInverse.mul(vec4(towards, 0)).xyz)
      const soft = float(1).sub(size).mul(0.45)
      return smoothstep(size.sub(soft), size.add(soft), clamp(dot(reflect(v.negate(), n), lamp), 0, 1)).mul(smoothstep(1.5, 1.05, surface))
    }
    const seen = u.lampColor.mul(reflex(u.lamp, u.lampSize)).add(mirrors)
    // photographers hold a lamp so that it shows below the upper lid. Without it eyes look dead
    const lowered = vec3(light.keyDir.x, light.keyDir.y.mul(mix(float(SPARK.lowest), float(SPARK.height), smoothstep(0.55, 1, u.hooded))), light.keyDir.z)
    const spark = light.keyColor.mul(light.keyStrength.min(1.5).mul(SPARK.bright)).mul(reflex(lowered, float(SPARK.size)))
    this.emissiveNode = glow.add(mix(spark, seen, light.photo).mul(u.catchlight.div(NATURAL)))
    this.receivedShadowNode = warmShadow(float(0.5)) as unknown as typeof this.receivedShadowNode
  }

  override setupLightingModel() {
    return new ScatterModel(vec3(0.34, 0.24, 0.2), { clearcoat: true, sheen: false })
  }

  /** The light of the photo: how much of it gets to the eye, before the shade of the lids, what shines on it, and how both differ from place to place. */
  setPhoto(shade: Vec3, glint: Glint | null, look: Rgba | null, hooded = 1): void {
    const { u } = this
    u.shade.value.setRGB(...shade)
    u.hooded.value = hooded
    this.look.value.dispose()
    this.look.value = lookTexture(look)
    u.looked.value = look ? 1 : 0
    u.row.value = look ? 1 / look.height : 0.5
    if (!glint) return void u.lampColor.value.setRGB(0, 0, 0)
    // no brighter than white if it can be larger instead, so that nothing of it is lost
    const area = Math.min(SPOTS[1], Math.max(SPOTS[0], ...glint.power))
    u.lamp.value.set(...glint.towards)
    // the reflected direction turns twice as fast as the surface
    u.lampSize.value = Math.cos(2 * Math.asin(Math.sqrt(area / Math.PI) / (DOME * BALL)))
    u.lampColor.value.setRGB(...glint.power).multiplyScalar(1 / area)
  }

  /** Colours measured in the photo, or null for an avatar without one. */
  setMeasured(eyes: Scan['eyes'] | null): void {
    this.iris.pupil = eyes?.pupil ?? PUPIL
    if (eyes) {
      this.iris.color.setRGB(...eyes.iris)
      this.iris.rim.setRGB(...eyes.rim)
      this.u.white.value.setRGB(...eyes.white)
    } else {
      this.iris.color.copy(DEFAULT_IRIS)
      this.iris.rim.set('#2a1a10')
      this.u.white.value.setRGB(0.56, 0.52, 0.49)
    }
  }

  setLook(spec: EyeSpec): void {
    const { u, iris } = this
    if (spec.color) {
      u.iris.value.set(spec.color)
      u.rim.value.set(spec.color).multiplyScalar(0.32)
    } else {
      u.iris.value.copy(iris.color)
      u.rim.value.copy(iris.rim)
    }
    u.brightness.value = spec.brightness
    // a half leaves the pupils as they are in the photo
    u.pupil.value = Math.min(WIDEST, iris.pupil * 4 ** (spec.pupil - 0.5))
    u.catchlight.value = spec.catchlight
  }

  setTurn(yaw: number, pitch: number): void {
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)]
    this.u.across.value.set(cy, -sy * sp, sy * cp)
    this.u.up.value.set(0, cp, sp)
  }

  override dispose(): void {
    this.look.value.dispose()
    super.dispose()
  }
}
