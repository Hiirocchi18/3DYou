import { Color, FrontSide, MeshPhysicalNodeMaterial, type Node, type Texture, type TextureNode } from 'three/webgpu'
import { attribute, clamp, dot, exp, float, floor, Fn, fract, length, max, min, mix, normalize, normalMap, normalViewGeometry, pow, sin, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'
import { buildSkinNodeMaterial } from '@vendor/charbaby/web/charbaby-materials-webgpu.js'
import type { AvatarSpec } from '@/avatar/spec'
import { luminance } from '@/core/image'
import type { Vec3 } from '@/core/vec'
import type { HeadPackData } from './headPack'
import type { LightUniforms } from './lightUniforms'
import { MOUTH_MAP } from './mouthLight'
import { ScatterModel, warmShadow } from './ScatterModel'
import { plainTexture } from './textures'

export interface SkinMaps {
  color: Texture
  /** Alpha: the third value of the light in the photo, see `extra`. */
  normal: Texture | null
  /**
   * Red: highlights of the photo (square root). Blue: the share of its light that gets to a place, which is less in shadows
   * and more in spots of sun (square root, 128 for the usual light). Alpha, and that of the normal map: how warm and how
   * rosy the light is there, see `Shadow` in the bake module. Green: how far those are known.
   */
  extra: Texture | null
}

/** Shared maps that do not depend on whose skin it is. */
export interface SkinBase {
  masks: [Texture, Texture, Texture]
  relief: Texture
  head: HeadPackData
}

const LUMA = vec3(0.2126, 0.7152, 0.0722)

const hash2 = Fn(([p]: [Node<'vec2'>]) => {
  const q = vec3(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)), dot(p, vec2(419.2, 371.9)))
  return fract(sin(q).mul(43758.5453))
})

/** Round marks of random size, one per cell at most, with soft edges. */
const spots = Fn(([p, density]: [Node<'vec2'>, Node<'float'>]) => {
  const cell = floor(p)
  const h = hash2(cell)
  const size = mix(float(0.1), float(0.3), h.z.mul(h.z))
  const centre = mix(vec2(0.32), vec2(0.68), h.xy)
  const d = length(fract(p).sub(centre))
  const present = smoothstep(h.z.mul(0.93), h.z.mul(0.93).add(0.12), density)
  return float(1).sub(smoothstep(size.mul(0.35), size, d)).mul(present)
})

/** What the layers of oil and skin mirror on average in the light of a studio, as a colour. */
const MIRRORED = 0.022
/** Hair that is drawn on the skin keeps this much of the gloss of skin. */
const DULL = 0.12
/** Within the face, what has less than these shares of the lightness of the skin is hair as well: brows and beard. */
const DARK = [0.45, 0.22] as const
/** Share of the light that the walls of the mouth throw back, against that of skin that faces the lamps. */
const WALLS = [0.42, 0.26, 0.24] as const

/**
 * Skin. charbaby's graph supplies zone roughness, the oil layer, pores and light through thin tissue; this
 * class adds diffuse scattering, everything the "Finish" tab changes, and colour that stays true to a photo.
 * All controls are uniforms, and maps are swapped inside the texture nodes, so nothing recompiles.
 */
export class SkinMaterial extends MeshPhysicalNodeMaterial {
  private readonly u = {
    lightness: uniform(0),
    warmth: uniform(0),
    saturation: uniform(0),
    smooth: uniform(0),
    shine: uniform(0.35),
    relief: uniform(1),
    blush: uniform(0),
    freckles: uniform(0),
    lips: uniform(new Color('#a8433f')),
    lipsAmount: uniform(0),
    lipsGloss: uniform(0.3),
    shadow: uniform(new Color('#7a5a4a')),
    shadowAmount: uniform(0),
    liner: uniform(new Color('#1a1412')),
    linerAmount: uniform(0),
    brows: uniform(new Color('#3a271b')),
    browsAmount: uniform(0),
    scalp: uniform(new Color('#3a271b')),
    scalpAmount: uniform(0),
    /** 1 when the alpha of the colour map tells where the hair of this person grows, and 1 when they wear other hair, or none. */
    ownScalp: uniform(0),
    otherHair: uniform(0),
    tone: uniform(new Color('#c8a08c')),
    /** Relief read from the colour map, for skins that come without a normal map. */
    drawnRelief: uniform(1),
    normalStrength: uniform(0),
    scatter: uniform(1),
    /** Colour of the highlights in the photo. */
    glint: uniform(new Color(1, 1, 1)),
  }
  private readonly blank = { normal: plainTexture(128, 128, 255), extra: plainTexture(0, 0, 128), color: plainTexture(200, 160, 140, true) }
  private readonly colorNodes: TextureNode[] = []
  private readonly normalNodes: TextureNode[] = []
  private readonly extraNodes: TextureNode[] = []
  private readonly scatterWidth: Node<'vec3'>

  /**
   * `reach` is the share of the light around the avatar that gets to a vertex, and `deep` tells what the inside of the mouth
   * looks like in the photo. The geometry also needs the attribute 'inside' of HeadParts.
   */
  constructor(base: SkinBase, light: LightUniforms, reach: Node<'float'>, deep: Node<'color'>) {
    super()
    this.name = 'Skin'
    this.side = FrontSide
    this.ior = 1.42
    this.sheenColor = new Color(0.9, 0.86, 0.84)
    this.sheenRoughness = 0.62
    const { u, blank } = this
    const at = uv()
    const [body, face, marks] = base.masks
    const zone = texture(body, at)
    const mark = texture(marks, at)
    const [fx, fy, fw, fh] = base.head.faceRect
    const faceUv = at.sub(vec2(fx, fy)).div(vec2(fw, fh))
    const onFace = faceUv.x.greaterThan(0).and(faceUv.x.lessThan(1)).and(faceUv.y.greaterThan(0)).and(faceUv.y.lessThan(1))
    const drawn = texture(face, clamp(faceUv, 0.001, 0.999)).mul(onFace.select(float(1), float(0)))
    const lips = drawn.r
    const lid = drawn.g
    const liner = drawn.b
    const brow = drawn.a
    const studio = float(1).sub(light.photo)

    // --- charbaby's skin graph ---
    const graph = buildSkinNodeMaterial(
      { name: 'Skin', map: blank.color, normalMap: blank.normal, roughnessMap: plainTexture(0, 118, 255), roughness: 1, side: FrontSide },
      { micro_normal_tile: Math.round(base.head.uvScale.head / 0.019), sss_strength: 0.7, cavity_ao_strength: 0.5, oil_specular_strength: 0.11, sss_falloff_rgb: [0.98, 0.36, 0.2] },
      { pbr_packed: body, micro_normal: base.relief },
      light,
    )
    const inner = (graph.userData.charbabyWebGPU as { uniforms: { uMicroScale: { value: number } } }).uniforms
    this.microScale = inner.uMicroScale

    // --- colour ---
    const map = texture(blank.color, at)
    const soft = texture(blank.color, at).bias(float(3.2))
    this.colorNodes.push(map, soft)
    // A photo shows skin together with the light that its surface mirrors from everywhere. Lamps bring that back in every
    // other scene, so it is taken out of the colour there, or dark skin would look as if it were dusted with ash.
    const fromPhoto = u.normalStrength.greaterThan(0).select(float(1), float(0))
    // Skin is oily, while hair mirrors the lamps along its strands only. What lies on the skin as a picture of hair would get a
    // grey film: the first centimetre behind the hairline, the scalp between strands, brows and beard. See `coverOf` for the alpha.
    const rooted = clamp(float(1).sub(map.a).mul(2), 0, 1).mul(u.ownScalp).mul(float(1).sub(u.otherHair))
    const darkness = dot(map.rgb, LUMA).div(max(dot(u.tone as unknown as Node<'vec3'>, LUMA), 0.001))
    const browed = smoothstep(DARK[0], DARK[1], darkness).mul(onFace.select(float(1), float(0))).mul(fromPhoto).mul(float(1).sub(lips))
    const drawnHair = max(rooted, browed)
    const bare = (color: Node<'vec3'>) => mix(color, color.mul(color).div(color.add(float(MIRRORED).mul(float(1).sub(drawnHair)))), studio.mul(fromPhoto))
    // the photo leaves the beginning of the hair on the skin, which only fits to the hair of the photo
    const hairline = smoothstep(0.995, 0.88, min(map.a, soft.a)).mul(u.ownScalp)
    const redrawn = mix(u.tone, u.scalp, mark.r.mul(clamp(u.scalpAmount, 0, 1)).mul(0.5))
    const seen = mix(bare(map.rgb), redrawn, hairline.mul(u.otherHair))
    const lit = mix(bare(soft.rgb), redrawn, smoothstep(0.995, 0.88, soft.a).mul(u.ownScalp).mul(u.otherHair))
    // evening out removes marks and pores but keeps lips, lids and brows drawn
    const drawnParts = max(max(lips, brow), liner)
    const even = mix(seen, mix(lit, seen, 0.12), u.smooth.mul(0.92).mul(float(1).sub(drawnParts.mul(0.85))))
    // lightness bends the tone curve instead of scaling it, so highlights in the map never clip
    const gain = pow(float(2), u.lightness.mul(1.15))
    const toned = even.mul(gain).div(even.mul(gain.sub(1)).mul(0.75).add(1))
    const warm = toned.mul(vec3(u.warmth.mul(0.09).add(1), u.warmth.mul(0.005).add(1), u.warmth.mul(-0.2).add(1)))
    const grey = dot(warm, LUMA)
    let color: Node<'vec3'> = max(mix(vec3(grey), warm, u.saturation.mul(0.65).add(1)), vec3(0.0005))
    // blood under the skin: absorbs green and blue
    color = color.mul(exp(vec3(-0.02, -0.75, -0.55).mul(u.blush.mul(mark.g))))
    const p = at.mul(base.head.uvScale.head / 0.0042)
    const tooth = mark.b.mul(u.freckles)
    const freckle = clamp(spots(p, tooth.mul(0.95)).mul(0.7).add(spots(p.mul(1.9).add(17.3), tooth).mul(0.55)), 0, 1)
    color = color.mul(exp(vec3(-0.42, -0.85, -1.15).mul(freckle.mul(0.8))))
    // short hair on a bare scalp, and the shade below longer hair
    const grain = texture(base.relief, at.mul(base.head.uvScale.head / 0.013)).b
    const scalp = mix(mark.r, smoothstep(0.5, 0.08, map.a), u.ownScalp.mul(float(1).sub(u.otherHair)))
    // where hair begins, pore after pore takes on its colour
    const pore = smoothstep(0.2, 0.85, grain).mul(0.75)
    const stubble = clamp(smoothstep(pore, pore.add(0.35), scalp).mul(u.scalpAmount).mul(mix(float(1.25), float(0.35), smoothstep(0.25, 0.8, grain))), 0, 1)
    color = mix(color, u.scalp.mul(0.8).add(color.mul(0.12)), stubble.mul(0.85))
    // make-up is pigment on top of skin: it multiplies the shading that the map already holds
    const shade = clamp(dot(seen, LUMA).div(max(dot(lit, LUMA), 0.001)), 0.55, 1.5)
    color = mix(color, u.shadow.mul(shade), lid.mul(u.shadowAmount).mul(0.85))
    color = mix(color, u.brows.mul(shade), smoothstep(0.35, 1, brow).mul(u.browsAmount).mul(mix(float(0.75), float(0.4), smoothstep(0.3, 0.8, grain))))
    color = mix(color, u.lips.mul(mix(float(1), shade, 0.8)), lips.mul(u.lipsAmount).mul(0.92))
    color = mix(color, u.liner, liner.mul(u.linerAmount))
    const crease = mix(float(1), clamp(grain.mul(0.5).add(mix(float(0.75), float(0.68), studio)), 0.7, 1.12), u.relief.mul(0.22))
    // the walls of the mouth turn away from whatever shines between the lips, so beside the teeth of a smile it is dark
    const beside = at.y.lessThan(MOUTH_MAP.bend).select(float(MOUTH_MAP.left), float(MOUTH_MAP.above))
    const inMouth = at.x.greaterThan(beside).and(at.y.lessThan(MOUTH_MAP.top)).select(float(1), float(0))
    this.colorNode = vec4(color.mul(crease).mul(mix(vec3(1), vec3(...WALLS), inMouth)), 1)

    // --- relief ---
    // light and dark in a skin photo mostly follow creases, so the colour map also gives shape
    const step = 1 / 2048
    const tone = (offset: Node<'vec2'>) => {
      const s = texture(blank.color, at.add(offset))
      this.colorNodes.push(s)
      return dot(s.rgb, LUMA)
    }
    // the floor keeps the noise of dark maps from turning into bumps
    const here = dot(lit, LUMA).add(0.09)
    const slope = vec2(tone(vec2(step, 0)).sub(tone(vec2(-step, 0))), tone(vec2(0, step)).sub(tone(vec2(0, -step)))).div(here)
    const lipLines = lips.mul(1.6).add(1)
    const shaped = normalMap(vec4(normalize(vec3(clamp(slope.mul(u.drawnRelief).mul(u.relief).mul(-1.1).mul(lipLines), -0.7, 0.7), 1)).mul(0.5).add(0.5), 1))
    const measured = texture(blank.normal, at)
    this.normalNodes.push(measured)
    const scanned = normalMap(measured, vec2(u.normalStrength, u.normalStrength))
    const pores = graph.normalNode as Node<'vec3'>
    // the three reliefs perturb the same smooth normal, so their differences add up
    // in the light of the photo only the measured one counts, because the colours were worked out with it
    this.normalNode = normalize(pores.add(shaped).sub(normalViewGeometry.mul(2)).mul(studio).add(scanned))

    // --- gloss ---
    const zoned = graph.roughnessNode as Node<'float'>
    const lipRough = mix(float(0.42), float(0.16), u.lipsGloss.mul(u.lipsAmount))
    const dry = clamp(zoned.mul(mix(float(1.2), float(0.58), u.shine)).sub(drawnParts.mul(0.02)), 0.2, 0.95)
    this.roughnessNode = mix(mix(dry, lipRough, lips.mul(0.8)), float(0.32), mark.a.mul(0.8))
    // nothing shiny in deep folds: they only see dark skin
    const sheltered = smoothstep(0.08, 0.55, zone.g)
    const oily = mix(float(1), float(DULL), max(drawnHair, stubble)).mul(studio)
    const oil = (graph.clearcoatNode as Node<'float'>).mul(u.shine.mul(2.4))
    const wetLips = lips.mul(u.lipsGloss.mul(u.lipsAmount).mul(0.8).add(0.1))
    this.clearcoatNode = clamp(oil.add(u.shine.mul(u.shine).mul(0.12).mul(zone.g)).add(wetLips), 0, 0.9).mul(sheltered).mul(oily)
    this.clearcoatRoughnessNode = mix(mix(float(0.42), float(0.3), u.shine), mix(float(0.3), float(0.12), u.lipsGloss), lips)
    this.specularIntensityNode = mix(float(0.85), float(1.3), u.shine).mul(mix(float(0.15), float(1), sheltered)).mul(oily)
    this.sheenNode = vec3(0.9, 0.84, 0.8).mul((graph.sheenNode as Node<'float'>).mul(0.75)).mul(oily).mul(float(1).sub(lips))

    // --- light inside the skin ---
    const extra = texture(blank.extra, at)
    this.extraNodes.push(extra)
    // hollows are lit by light that has bounced off skin, so they turn red rather than grey
    // light gets into the mouth between the lips alone, however dark its walls are when it is closed
    const sheltering = mix(min(zone.g, reach), attribute<'float'>('inside', 'float'), inMouth)
    const bounced = (open: Node<'float'>) => pow(vec3(open), vec3(0.82, 1.02, 1.08))
    // in its own light, the photo shows where its shadows lie. They stay out of the colours, so that they vanish in other light.
    // What it noted about light at the old hairline was meant for that hair, and would tint the skin drawn there for another style.
    const kept = float(1).sub(hairline.mul(u.otherHair))
    const held = extra.g.mul(fromPhoto).mul(kept)
    const share = mix(float(1), extra.b.mul(255 / 128), kept)
    const [warmer, rosier] = [extra.a, measured.a].map((byte) => byte.mul(255).sub(191).div(100).mul(kept))
    const cast = share.mul(share).mul(exp(vec3(rosier.add(warmer), rosier.negate(), rosier.sub(warmer))))
    const inPhoto = cast.mul(mix(bounced(sheltering), vec3(1), held)).mul(mix(vec3(1), deep, inMouth))
    this.occlusion = mix(bounced(sheltering), inPhoto, light.photo)
    this.scatterWidth = vec3(0.52, 0.2, 0.1).mul(zone.a.mul(0.95).add(0.2)).mul(u.scatter)
    // only ears are thin enough to glow; around eyes and mouth the thickness ends in a cavity
    const lift = clamp(color.div(max(seen, vec3(0.02))), 0, 3)
    const glow = (graph.emissiveNode as Node<'vec3'>).mul(lift).mul(studio).mul(onFace.select(float(0.16), float(1)))
    // the photo's own highlights belong to its own light only, and have the colour that this has at the place
    const hue = cast.div(max(dot(cast, LUMA), 0.0001))
    this.emissiveNode = glow.add(hue.mul(u.glint).mul(extra.r.mul(extra.r)).mul(light.photo))
    this.receivedShadowNode = warmShadow(float(0.75)) as unknown as typeof this.receivedShadowNode

    // the graph has texture nodes of its own for the maps that change with the person
    const own = new Map<Texture, TextureNode[]>([
      [blank.color, this.colorNodes],
      [blank.normal, this.normalNodes],
      [blank.extra, this.extraNodes],
    ])
    for (const root of [graph.normalNode, graph.roughnessNode, graph.emissiveNode, graph.clearcoatNode])
      root?.traverse((node) => {
        const t = node as TextureNode
        const list = t.isTextureNode ? own.get(t.value) : undefined
        if (list && !list.includes(t)) list.push(t)
      })
  }

  private readonly microScale: { value: number }
  private readonly occlusion: Node<'vec3'>

  override setupLightingModel() {
    return new ScatterModel(this.scatterWidth, { clearcoat: true, sheen: true }, this.occlusion)
  }

  /**
   * `person` belongs to maps from a photo: its light, whose highlights are in the maps, the tone of the skin, and whether the
   * colour map tells where their hair grows.
   */
  setMaps(maps: SkinMaps | null, person: { light: ArrayLike<number>; tone: Vec3; hairline: boolean } | null = null): void {
    const { blank, u } = this
    const put = (nodes: TextureNode[], value: Texture) => nodes.forEach((node) => (node.value = value))
    put(this.colorNodes, maps?.color ?? blank.color)
    put(this.normalNodes, maps?.normal ?? blank.normal)
    put(this.extraNodes, maps?.extra ?? blank.extra)
    u.normalStrength.value = maps?.normal ? 1 : 0
    u.drawnRelief.value = maps?.normal ? 0.25 : 1
    u.ownScalp.value = person?.hairline ? 1 : 0
    if (person) {
      const [r, g, b] = [person.light[0], person.light[1], person.light[2]]
      u.tone.value.setRGB(...person.tone)
      u.glint.value.setRGB(r, g, b).multiplyScalar(1 / Math.max(1e-3, luminance(r, g, b)))
    }
  }

  setLook(skin: AvatarSpec['skin'], makeup: AvatarSpec['makeup'], brows: Vec3): void {
    const { u } = this
    for (const key of ['lightness', 'warmth', 'saturation', 'smooth', 'shine', 'relief', 'blush', 'freckles'] as const) u[key].value = skin[key]
    this.microScale.value = Math.min(1, 0.55 * skin.relief * (1 - skin.smooth * 0.6))
    u.lips.value.set(makeup.lips.color)
    u.lipsAmount.value = makeup.lips.amount
    u.lipsGloss.value = makeup.lips.gloss
    u.shadow.value.set(makeup.shadow.color)
    u.shadowAmount.value = makeup.shadow.amount
    u.liner.value.set(makeup.liner.color)
    u.linerAmount.value = makeup.liner.amount
    if (makeup.brows.color) u.brows.value.set(makeup.brows.color)
    else u.brows.value.setRGB(...brows)
    u.browsAmount.value = makeup.brows.amount
  }

  /** Shade of cut hair on the scalp: 0 bare, 1 dense stubble. `own` is the hair of the photo in its own colour. */
  setScalp(color: Color, amount: number, own: boolean): void {
    this.u.scalp.value.copy(color)
    this.u.scalpAmount.value = amount
    this.u.otherHair.value = own ? 0 : 1
  }

  override dispose(): void {
    for (const t of Object.values(this.blank)) t.dispose()
    super.dispose()
  }
}
