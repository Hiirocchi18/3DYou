/** Clothes measured in the photo, worn like any other garment. */
import type { FittedGarment, ScanGarment } from '@/avatar/types'
import type { OutfitItem } from '@/avatar/spec'
import { finer, samePoints } from '@/bake/finer'
import { TORN } from '@/bake/lit'
import { SKIN_VERTS } from '@/body/BodyModel'
import { BONE } from '@/body/skeleton'
import { smoothstep } from '@/core/linalg'
import { triangulate } from '@/core/mesh'
import { bind, line } from './build'
import { metresPerUv, type ClothMesh, type Sheet } from './cloth-mesh'
import { cutAlong } from './draft'
import type { Form } from './form'
import { foldHems } from './hems'
import { hiddenSkin } from './layers'
import { clothOf } from './prints'
import { clothNormals, pushOut, touch } from './tailor'
import { contactTree } from './tree'

/** Everything of a photo garment that fitting needs. The pictures stay with the caller. */
export interface ScanShape extends Omit<ScanGarment, 'maps'> {
  /** How much of each vertex is cloth, 0 to 1, where the picture cuts the garment out of its mesh. */
  cover: Float32Array
  /** 1 for vertices at holes in torn cloth: the mesh goes on there for the sake of threads, but hides no skin. */
  torn: Uint8Array
  /** Vertices after those of `offsets` lie in the middle between two others, given here in pairs. */
  halves: Uint32Array
  /** Tells apart garments that share an id. */
  stamp: number
}

/** Where the picture ends the cloth. A little inside its border, so that the border itself never shows. */
const EDGE = 0.58
/** Longest side in texels of a triangle at the edge of the cloth. */
const FINE = 7

const shapes = new WeakMap<ScanGarment, ScanShape>()
let stamps = 0

/** Takes the pictures off a photo garment, and reads from them where its cloth ends. */
export function shapeOfScan(source: ScanGarment): ScanShape {
  const known = shapes.get(source)
  if (known) return known
  const { maps, ...rest } = source
  const { width, height, data } = maps.color
  const alpha = (x: number, y: number) => data[(Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4 + 3]
  const coverAt = (u: number, v: number) => {
    const [x, y] = [u * width - 0.5, (1 - v) * height - 0.5]
    const [i, j] = [Math.floor(x), Math.floor(y)]
    const [s, t] = [x - i, y - j]
    return ((alpha(i, j) * (1 - s) + alpha(i + 1, j) * s) * (1 - t) + (alpha(i, j + 1) * (1 - s) + alpha(i + 1, j + 1) * s) * t) / 255
  }
  // glasses have shapes of their own
  const whole = source.glass || source.slot === 'shoes'
  const points = whole ? [] : samePoints(source.uvs.length / 2, [{ data: source.bindIds, size: 3 }, { data: source.bindWeights, size: 3 }, { data: source.offsets, size: 3 }])
  const mesh = whole ? { uvs: source.uvs, indices: source.indices, bones: source.bones, weights: source.weights, halves: new Uint32Array(0) } : finer(source, points, coverAt, EDGE, [FINE / width, FINE / height])
  const n = mesh.uvs.length / 2
  const cover = new Float32Array(n)
  const torn = new Uint8Array(n)
  for (let v = 0; v < n; v++) {
    const [i, j] = [Math.floor(mesh.uvs[v * 2] * width - 0.5), Math.floor((1 - mesh.uvs[v * 2 + 1]) * height - 0.5)]
    cover[v] = coverAt(mesh.uvs[v * 2], mesh.uvs[v * 2 + 1])
    // a hole has one even value over many texels, the edge of a hem rises from texel to texel
    let [even, all] = [0, 0]
    for (let b = -3; b <= 4; b++)
      for (let a = -3; a <= 4; a++) {
        const value = alpha(i + a, j + b)
        if (Math.abs(value - TORN) < 2) even++
        if (value > TORN - 2) all++
      }
    // straps of shoes fall off slowly at their edges, and are never ripped
    if (source.slot !== 'shoes' && even > 10 && all > 50) cover[v] = torn[v] = 1
  }
  const shape: ScanShape = { ...rest, ...mesh, cover, torn, stamp: ++stamps }
  shapes.set(source, shape)
  return shape
}


/**
 * Cuts the mesh where its picture ends and turns the edge in, like a hem. A picture alone would end the cloth
 * in a paper-thin, stepped line.
 */
function hemmed(mesh: ClothMesh, cover: Float32Array, torn: Uint8Array, form: Form): { mesh: ClothMesh; torn: Uint8Array } {
  const { positions, uvs, indices } = mesh
  const n = cover.length
  const sheet: Sheet = { positions, uvs, indices, regions: new Array<string>(n).fill('main'), occlusion: new Float32Array(n) }
  const cut = cutAlong(sheet, cover.map((x) => x - EDGE), '', null)
  const { blend } = cut
  if (!blend.length) return { mesh, torn }
  const cloth = foldHems(cut, { thick: 0.002, deep: 0.012 })
  const count = cloth.regions.length
  const bones = new Uint16Array(count * 4)
  const weights = new Float32Array(count * 4)
  const contacts = touch(cloth.positions, form.restTree)
  const { ids, weights: bindWeights } = bind(form, contacts)
  blend.forEach(([a, b, t], v) => {
    // skinning hardly changes along one edge of so fine a mesh
    const from = t < 0.5 ? a : b
    for (let k = 0; k < 4; k++) {
      bones[v * 4 + k] = mesh.bones[from * 4 + k]
      weights[v * 4 + k] = mesh.weights[from * 4 + k]
    }
    if (a !== b || a >= mesh.bindIds.length / 3) return
    for (let k = 0; k < 3; k++) {
      ids[v * 3 + k] = mesh.bindIds[a * 3 + k]
      bindWeights[v * 3 + k] = mesh.bindWeights[a * 3 + k]
    }
  })
  line(cloth, cut, bones, weights)
  const open = new Uint8Array(count)
  blend.forEach(([a, b], v) => (open[v] = torn[a] | torn[b]))
  return { mesh: { positions: cloth.positions, normals: clothNormals(cloth.positions, cloth.indices), uvs: cloth.uvs, indices: cloth.indices, bones, weights, shade: cloth.occlusion, bindIds: ids, bindWeights }, torn: open }
}

/** Bones of the shoulders, and how far straps lie above the skin there, in metres. */
const SHOULDER = new Set(['clavicle_l', 'clavicle_r', 'neck_01', 'neck_02', 'upperarm_l', 'upperarm_r'].map((name) => BONE[name]))
const STRAP = 0.0025

/**
 * The form smooths the hollows between neck and arm, and straps would float a centimetre above the skin there. Tops
 * without sleeves lie on the shoulders themselves.
 */
function lowerStraps(positions: Float32Array, { bones, weights }: ScanShape, form: Form): void {
  let sleeve = 0
  for (let v = 0; v < bones.length; v += 4) if (bones[v] === BONE.upperarm_l || bones[v] === BONE.upperarm_r) sleeve++
  if (sleeve > 0.05 * (bones.length / 4)) return
  const skin = contactTree(form.base, triangulate(form.plan.quads))
  const { restTree } = form
  for (let v = 0; v < positions.length / 3; v++) {
    let share = 0
    for (let k = 0; k < 4; k++) if (SHOULDER.has(bones[v * 4 + k])) share += weights[v * 4 + k]
    const [x, y, z] = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
    if (share < 0.05 || !restTree.closest(x, y, z, 0.02)) continue
    // only what lies on the form already
    const near = 1 - smoothstep(0.004, 0.015, Math.hypot(restTree.dx, restTree.dy, restTree.dz))
    if (!near || !skin.closest(x, y, z, 0.03)) continue
    const height = skin.dx * skin.nx + skin.dy * skin.ny + skin.dz * skin.nz
    if (height <= STRAP) continue
    const k = near * smoothstep(0.05, 0.5, share) * (1 - STRAP / height)
    positions[v * 3] -= skin.dx * k
    positions[v * 3 + 1] -= skin.dy * k
    positions[v * 3 + 2] -= skin.dz * k
  }
}

/** Trousers have cloth between the thighs, a skirt has none, and then one can look up to the plain layer below it. */
export function betweenLegs({ positions, indices }: Pick<ClothMesh, 'positions' | 'indices'>, base: Float32Array): boolean {
  // the legs part at the lowest skin in the middle of the body
  let fork = -1
  for (let v = 0; v < SKIN_VERTS; v++) if (Math.abs(base[v * 3]) < 0.004 && (fork < 0 || base[v * 3 + 1] < base[fork * 3 + 1])) fork = v
  const [height, depth] = [base[fork * 3 + 1], base[fork * 3 + 2]]
  const tree = contactTree(positions, indices)
  let [near, all] = [0, 0]
  for (let v = 0; v < SKIN_VERTS; v++) {
    const [x, y, z] = [base[v * 3], base[v * 3 + 1], base[v * 3 + 2]]
    if (y > height - 0.015 || y < height - 0.09 || Math.abs(x) > 0.05 || Math.abs(z - depth) > 0.04) continue
    all++
    if (tree.closest(x, y, z, 0.025)) near++
  }
  return near > 0.25 * all
}

/** The same points with those in the middle between two others behind them. */
function withHalves(points: Float32Array, halves: Uint32Array): Float32Array {
  const out = new Float32Array(points.length + (halves.length / 2) * 3)
  out.set(points)
  for (let n = 0; n < halves.length; n += 2) for (let k = 0; k < 3; k++) out[points.length + (n / 2) * 3 + k] = (out[halves[n] * 3 + k] + out[halves[n + 1] * 3 + k]) / 2
  return out
}

/** Skin this far outside of the cloth still belongs under it, in metres: the body was measured without its clothes. */
const POKE = 0.012

export function buildScan(source: ScanShape, form: Form, ease = 0): FittedGarment {
  const { bindIds, bindWeights, offsets, indices, halves } = source
  const own = new Float32Array(offsets.length)
  // tighter or looser moves the measured offset, never through the body
  const spread = 1 + 0.35 * Math.max(-1, Math.min(1, ease))
  for (let i = 0; i < own.length; i += 3)
    for (let c = 0; c < 3; c++) {
      let x = offsets[i + c] * spread
      for (let k = 0; k < 3; k++) x += bindWeights[i + k] * form.base[bindIds[i + k] * 3 + c]
      own[i + c] = x
    }
  // where a shirt and the trousers below it both lie close to the body, the shirt is the outer one
  pushOut(own, form.restTree, source.slot === 'outer' ? 0.0075 : source.slot === 'top' || source.slot === 'dress' ? 0.0045 : 0.002)
  if (source.slot === 'top' || source.slot === 'dress') lowerStraps(own, source, form)
  const positions = withHalves(own, halves)
  const whole: ClothMesh = { positions, normals: clothNormals(positions, indices), uvs: source.uvs, indices, bones: source.bones, weights: source.weights, shade: new Float32Array(positions.length / 3), bindIds, bindWeights }
  const { mesh, torn } = hemmed(whole, source.cover, source.torn, form)
  const cloth = clothOf(source.slot === 'shoes' ? 'leather' : source.slot === 'bottom' ? 'twill' : 'jersey')
  // the photo already shows the weave as far as it could be seen, and a drawn grain turns the leather of a shoe into that of a reptile
  const fabric = { ...cloth, ...(source.slot === 'shoes' ? { weave: 'smooth' as const } : {}), roughness: source.roughness, bump: cloth.bump * 0.6, sheen: cloth.sheen * 0.5, scale: cloth.scale * metresPerUv(mesh) }
  const dress = source.slot === 'dress'
  return {
    id: source.id, slot: source.slot, layer: source.layer,
    parts: [{ id: 'main', label: source.label, mesh, fabric, color: '#ffffff', twoSided: true, exposed: source.exposed }],
    hides: hiddenSkin(form, [torn.includes(1) ? { positions: mesh.positions, indices: mesh.indices.filter((_, i) => !torn[mesh.indices[i - (i % 3)]] && !torn[mesh.indices[i - (i % 3) + 1]] && !torn[mesh.indices[i - (i % 3) + 2]]) } : mesh], 0.045, 2, POKE),
    covers: { top: source.slot === 'top' || dress, bottom: source.slot === 'bottom' && betweenLegs(mesh, form.base) },
  }
}

/** Colour multiplies the photo, and a chosen fabric replaces its weave. */
export function styleScan(garment: FittedGarment, item: OutfitItem, maps: ScanGarment['maps']): FittedGarment {
  return {
    ...garment,
    parts: garment.parts.map((part) => {
      const color = item.colors.main ?? '#ffffff'
      const cloth = item.fabric ? clothOf(item.fabric, item.colors, color) : null
      return { ...part, color, maps, ...(cloth ? { fabric: { ...cloth, scale: cloth.scale * metresPerUv(part.mesh) } } : {}) }
    }),
  }
}
