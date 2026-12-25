/** What plastic, metal and lenses look like, and which material each part of a garment gets. */
import { AddEquation, Color, CustomBlending, DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, MeshPhysicalNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, RGBAFormat, SRGBColorSpace, UnsignedByteType, type Node } from 'three/webgpu'
import { float, mix, oneMinus, texture, uniform, uv, vec2, vec3 } from 'three/tsl'
import type { GarmentPart } from '@/avatar/types'
import { MOST_SEEN } from '@/bake/lit'
import type { Rgba } from '@/core/image'
import { garmentMaterial, type Surroundings } from './material'

/** Refractive indices of lenses that mirror as little as coated ones do: a third of what bare glass would for reading glasses, half of it for dark ones. */
const COATED = 1.26
const TINTED = 1.33

const shared = new WeakMap<Rgba, DataTexture>()

function picture(image: Rgba): DataTexture {
  let map = shared.get(image)
  if (!map) {
    map = new DataTexture(new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.length), image.width, image.height, RGBAFormat, UnsignedByteType)
    map.colorSpace = SRGBColorSpace
    map.magFilter = LinearFilter
    map.minFilter = LinearMipmapLinearFilter
    map.generateMipmaps = true
    map.anisotropy = 8
    map.needsUpdate = true
    shared.set(image, map)
  }
  return map
}

/** Clear lenses let the light through: they throw no shade. */
export const isClear = ({ fabric }: GarmentPart): boolean => fabric.weave === 'glass' && fabric.opacity < 0.5

/** The material of one part of a garment: cloth, or what glasses are made of. */
export function partMaterial(part: GarmentPart, around: Surroundings): MeshPhysicalNodeMaterial {
  const { fabric, maps } = part
  const lens = fabric.weave === 'glass'
  if (!lens && !maps?.seen) return garmentMaterial(part, around)
  const material = new MeshPhysicalNodeMaterial()
  material.name = `${part.id} ${fabric.id}`
  if (part.twoSided) material.side = DoubleSide
  material.color = new Color(part.color)
  const dye = uniform(material.color)
  const at = vec2(uv().x, oneMinus(uv().y))
  let own: Node<'vec3'> = vec3(dye.r, dye.g, dye.b)
  let shown = own
  if (maps) {
    if (maps.seen) shown = own.mul(texture(picture(maps.seen), at).rgb.mul(MOST_SEEN))
    own = own.mul(texture(picture(maps.color), at).rgb)
  }
  const { photo, reach } = around
  material.roughness = fabric.roughness
  // the light of a photo has no reflections, they are in its picture. Metal without any would be black
  material.metalnessNode = oneMinus(photo).mul(fabric.metalness)
  material.aoNode = mix(reach, float(1), photo)
  const colour = maps?.seen ? mix(own, shown, photo) : own
  if (!lens) {
    material.colorNode = colour
    return material
  }
  // clear lenses are not there at all in the light of the photo, dark ones are what the photo shows
  const hidden = mix(float(fabric.opacity), float(isClear(part) ? 0 : 1), photo)
  // others should see the eyes behind glasses for reading, and dark glass instead of a pale mirror
  material.ior = isClear(part) ? COATED : TINTED
  material.transparent = true
  material.depthWrite = false
  // what shines on glass is as bright as on anything else, however little of the glass itself can be seen
  material.blending = CustomBlending
  material.blendEquation = AddEquation
  material.blendSrc = OneFactor
  material.blendDst = OneMinusSrcAlphaFactor
  material.colorNode = colour.mul(hidden)
  material.opacityNode = hidden
  return material
}
