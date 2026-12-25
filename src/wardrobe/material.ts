/**
 * Draws cloth: threads at their true size, patterns, folds, textures from a photo or an asset, and the dull
 * inside of a garment. One shader serves WebGPU and WebGL 2.
 */
import { Color, DataTexture, DoubleSide, FloatType, FrontSide, LinearFilter, LinearMipmapLinearFilter, MeshPhysicalNodeMaterial, NearestFilter, RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType, type Node } from 'three/webgpu'
import { float, frontFacing, ivec2, max, mix, mx_noise_float, normalMap, oneMinus, saturate, smoothstep, texture, textureLoad, uniform, uv, varying, vec2, vec3, vertexIndex } from 'three/tsl'
import type { GarmentPart } from '@/avatar/types'
import { MOST_LIGHT } from '@/bake/lit'
import type { Rgba } from '@/core/image'
import { isCloth, metresPerUv, type ClothMesh } from './cloth-mesh'
import { isPrinted, printMask } from './prints'
import { weaveTile, wrinkleTile } from './weaves'

const shared = new WeakMap<Rgba, DataTexture>()

/** One texture per image, however many garments use it. Repeating detail with mip maps. */
function repeating(image: Rgba): DataTexture {
  let map = shared.get(image)
  if (!map) {
    map = new DataTexture(new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.length), image.width, image.height, RGBAFormat, UnsignedByteType)
    map.wrapS = map.wrapT = RepeatWrapping
    map.magFilter = LinearFilter
    map.minFilter = LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.anisotropy = 8
    map.needsUpdate = true
    shared.set(image, map)
  }
  return map
}

const picture = (image: Rgba, srgb: boolean): DataTexture => {
  const known = shared.get(image)
  const map = repeating(image)
  if (!known && srgb) map.colorSpace = SRGBColorSpace
  return map
}

/** Fold depth and place of prints per vertex, read by vertex number so that any renderer can use the plain mesh. */
function shadeTexture({ shade, threads }: ClothMesh): { map: DataTexture; width: number } {
  const width = Math.max(1, Math.ceil(Math.sqrt(shade.length)))
  const height = Math.max(1, Math.ceil(shade.length / width))
  const data = new Float32Array(width * height * 4)
  for (let i = 0; i < shade.length; i++) {
    data[i * 4] = Math.min(1, Math.max(0, shade[i]))
    if (threads) data.set([threads[i * 2], threads[i * 2 + 1]], i * 4 + 1)
  }
  const map = new DataTexture(data, width, height, RGBAFormat, FloatType)
  map.minFilter = map.magFilter = NearestFilter
  map.needsUpdate = true
  return { map, width }
}

/** A colour that can change later without a new shader. */
const dyed = (value: Color): Node<'vec3'> => {
  const u = uniform(value)
  return vec3(u.r, u.g, u.b)
}

/** How strongly each weave shows small creases. */
const CREASES: Record<string, number> = { linen: 0.26, plain: 0.2, twill: 0.13, denim: 0.16, satin: 0.16, ripstop: 0.26, jersey: 0.09, leather: 0.3, suede: 0.18, wool: 0.06, velvet: 0.1, corduroy: 0.08 }
/** Tangents come from the texture layout, triangle by triangle, so that true anisotropy would show facets. */
const LUSTRE: Record<string, number> = { satin: 0.35, ripstop: 0.12 }

/** Weaves without a gloss of their own. */
const MATT = new Set(['linen', 'plain', 'twill', 'denim', 'jersey', 'suede', 'wool', 'corduroy'])
/** What cloth and leather mirror on average in the light of a studio, as a colour. */
const MIRRORED = { matt: 0.011, smooth: 0.022 }

/** What the avatar around a garment does to its light. */
export interface Surroundings {
  /** 1 in the light of the photo. */
  photo: Node<'float'>
  /** Share of the light that gets to a vertex. */
  reach: Node<'float'>
}

/**
 * The shader for one part of a garment. The mesh must keep its vertex order. Dispose the material when the
 * part is no longer shown; that also frees the textures that belong to it alone.
 */
export function garmentMaterial(part: GarmentPart, around?: Surroundings): MeshPhysicalNodeMaterial {
  const { fabric, maps, twoSided } = part
  const material = new MeshPhysicalNodeMaterial()
  material.name = `${part.id} ${fabric.id}`
  material.side = twoSided ? DoubleSide : FrontSide
  const own: DataTexture[] = []

  material.color = new Color(part.color)
  let tint: Node<'vec3'> = dyed(material.color)
  let rough: Node<'float'> = float(fabric.roughness)
  let open: Node<'float'> = float(1)
  let slope: Node<'vec2'> = vec2(0, 0)
  /** What the photo's light did here beyond the smooth light around the avatar. */
  let glow: Node<'vec3'> | null = null
  const at = uv()
  const metres = metresPerUv(part.mesh)
  const plane = at.mul(metres)
  // the inside shows the back of the cloth: no pattern, a little flatter
  const outside = frontFacing.select(float(1), float(0))

  let perVertex: Node<'vec4'> | null = null
  if (isCloth(part.mesh)) {
    const { map, width } = shadeTexture(part.mesh)
    own.push(map)
    perVertex = varying(textureLoad(map, ivec2(vertexIndex.mod(width).toInt(), vertexIndex.div(width).toInt())))
  }

  if (isPrinted(fabric)) {
    const mask = printMask(fabric.print.id)
    if (mask) {
      // patterns follow the threads of the cloth, not the way its pieces are packed on the texture
      const straight = perVertex && isCloth(part.mesh) && part.mesh.threads ? perVertex.yz : plane
      const cover = texture(repeating(mask), straight.div(fabric.print.size))
      const show = mix(float(0.35), float(1), outside)
      tint = mix(tint, dyed(new Color(fabric.print.colors[0])), cover.r.mul(show))
      tint = mix(tint, dyed(new Color(fabric.print.colors[1])), cover.g.mul(show))
    }
  }

  if (maps) {
    const flipped = vec2(at.x, oneMinus(at.y))
    const seen = texture(picture(maps.color, true), flipped)
    tint = tint.mul(seen.rgb)
    material.opacityNode = seen.a
    material.alphaTest = 0.5
    if (maps.normal) {
      const relief = texture(picture(maps.normal, false), flipped)
      slope = slope.add(relief.xy.mul(2).sub(1.0039))
      if ('packed' in maps) {
        open = open.mul(relief.b)
        tint = tint.mul(relief.b.mul(0.45).add(0.55))
      }
    }
    if (maps.extra) {
      const extra = texture(picture(maps.extra, false), flipped)
      rough = rough.mul(mix(float(0.7), float(1.15), extra.g))
      open = open.mul(extra.b)
    }
    if (maps.light && around) {
      const root = texture(picture(maps.light, false), flipped).rgb
      glow = mix(vec3(1), root.mul(root).mul(MOST_LIGHT), around.photo)
    }
  }
  // a photo in its own light already shows threads and wear
  const drawn: Node<'float'> = glow && around ? oneMinus(around.photo.mul(0.85)) : float(1)

  const tile = weaveTile(fabric.weave)
  if (tile) {
    const threads = texture(repeating(tile.image), at.mul(fabric.scale / tile.repeats))
    slope = slope.add(threads.xy.mul(2).sub(1.0039).mul(fabric.bump * 1.6))
    const tone = threads.b.mul(2).sub(1.0039).mul(drawn)
    // light threads move towards white, dark ones towards black, so that every dye keeps its character
    const lift = saturate(tone).mul(0.62)
    const drop = saturate(tone.negate()).mul(0.8)
    tint = mix(tint, tint.mul(0.35).add(0.65), lift).mul(oneMinus(drop))
    rough = rough.add(oneMinus(threads.a).mul(0.12))
    if (fabric.weave === 'sequin') rough = rough.add(oneMinus(smoothstep(0.02, 0.2, threads.a)).mul(0.7))
  }
  const crease = CREASES[fabric.weave] ?? 0
  if (crease > 0) slope = slope.add(texture(repeating(wrinkleTile()), plane.div(0.36)).xy.mul(2).sub(1.0039).mul(crease * (maps?.normal ? 0.5 : 1)))

  if (fabric.metalness < 0.5 && fabric.weave !== 'smooth' && fabric.weave !== 'glass') {
    // uneven dye and wear over a few centimetres keeps large areas from looking printed
    const cloud = mx_noise_float(plane.mul(vec2(23, 15))).mul(0.6).add(mx_noise_float(plane.mul(vec2(61, 7))).mul(0.4))
    tint = tint.mul(cloud.mul(fabric.weave === 'denim' ? 0.2 : fabric.weave === 'leather' || fabric.weave === 'suede' ? 0.12 : 0.05).mul(drawn).add(1))
  }

  if (perVertex) {
    const deep = perVertex.x
    open = open.mul(oneMinus(deep.mul(0.62)))
    tint = tint.mul(oneMinus(deep.mul(0.4)))
    // raised edges of worn cloth and leather are rubbed lighter
    if (fabric.weave === 'denim') tint = mix(tint, tint.mul(0.6).add(0.32), smoothstep(0.06, 0, deep).mul(0.1))
  }

  open = open.mul(mix(float(0.55), float(1), outside))
  // clothes of the photo hold some of its shade in their colours
  if (around) open = open.mul(maps && !('packed' in maps) ? mix(float(1), around.reach, oneMinus(around.photo).mul(0.6)) : around.reach)
  const dry = tint.mul(mix(float(0.72), float(1), outside))
  const lit = around && part.exposed ? dry.mul(mix(float(1), float(part.exposed), around.photo)) : dry
  // The photo shows cloth together with what it mirrors from everywhere, and the lamps of every other scene add that again:
  // it leaves the colour there, or black and navy would turn grey. The fibres of matt cloth mirror little anyway.
  const matt = MATT.has(fabric.weave)
  if (glow && around) {
    const bare = lit.mul(lit).div(lit.add(matt ? MIRRORED.matt : MIRRORED.smooth))
    material.colorNode = mix(bare, lit, around.photo).mul(glow)
    if (matt) material.specularIntensity = 0.4
  } else material.colorNode = lit
  material.roughnessNode = saturate(max(rough, 0.03))
  material.aoNode = open
  material.normalNode = normalMap(vec3(slope.mul(0.5).add(0.5), 1))
  material.metalness = fabric.metalness
  if (fabric.sheen > 0) {
    material.sheenNode = tint.mul(0.75).add(0.12).mul(fabric.sheen * (glow && matt ? 0.28 : 0.55)).mul(open)
    material.sheenRoughness = fabric.weave === 'velvet' ? 0.3 : 0.55
  }
  const lustre = LUSTRE[fabric.weave] ?? 0
  if (lustre > 0) {
    // long floating threads give two highlights: a broad one in the colour of the dye and a tighter one on top
    material.clearcoat = lustre
    material.clearcoatRoughness = 0.3
    material.specularIntensity = 0.7
  }
  if (fabric.weave === 'leather') {
    material.clearcoat = 0.18
    material.clearcoatRoughness = 0.42
  }
  if (fabric.weave === 'glass') {
    material.transparent = true
    material.opacity = fabric.opacity
    material.depthWrite = false
  } else if (fabric.opacity < 1) {
    material.transparent = true
    material.opacity = fabric.opacity
  }
  if (own.length) material.addEventListener('dispose', () => own.forEach((map) => map.dispose()))
  return material
}

/** Changes the colour of a garment material without compiling it again. */
export function dye(material: MeshPhysicalNodeMaterial, hex: string): void {
  material.color.set(hex)
}
