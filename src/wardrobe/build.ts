/** Makes one garment for one body: cut, weights, rest pose, contact, parts. Runs in the worker and in tests. */
import type { FittedGarment, GarmentPart, SurfaceMaps } from '@/avatar/types'
import type { Hex, OutfitItem } from '@/avatar/spec'
import { extract, threadsOf, mendRips, metresPerUv, pick, squareUvs, type ClothMesh, type Sheet } from './cloth-mesh'
import { skinPositions } from '@/core/mesh'
import type { Vec3 } from '@/core/vec'
import { clothOf } from './prints'
import { ARM, beanieSheet, capSheet, cutAlong, draftSheet, skirtSheet } from './draft'
import { fittedSheet } from './fitted'
import { BONE, type Form } from './form'
import { foldHems, letDown, levelLegs, withoutInside } from './hems'
import { cutDesign, cutGlasses } from './humanoit'
import { RECIPE, type CutSource, type DraftSource, type FittedSource, type Knobs, type Recipe } from './recipes'
import { clothNormals, follow, lift, restOnShoulders, roundNeck, settle, spanSeat, touch, tuckIn, unpose, weightCloth, weldVertices, type Contacts } from './tailor'
import { SKIN_VERTS } from '@/body/BodyModel'
import { hiddenSkin, press } from './layers'
import { contactTree, type ContactTree } from './tree'

const knobs = (item: OutfitItem): Knobs => ({ ...item.adjust, ease: item.ease })

/** The whole garment as one mesh, with the region of each vertex. */
export interface Tailored {
  mesh: ClothMesh
  regions: string[]
}

/** Three skin vertices and weights that carry each point of cloth. */
export const bind = (form: Form, contacts: Contacts) => {
  const n = contacts.gap.length
  const ids = new Uint16Array(n * 3)
  const weights = new Float32Array(n * 3)
  const { triangles, source } = form.plan
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) ids[i * 3 + k] = source[triangles[contacts.face[i] + k]]
    weights[i * 3] = 1 - contacts.u[i] - contacts.v[i]
    weights[i * 3 + 1] = contacts.u[i]
    weights[i * 3 + 2] = contacts.v[i]
  }
  return { ids, weights }
}

/** Vertices of folded hems and linings that face the body. They stay below the outside of the same cloth. */
function innerWall(positions: Float32Array, indices: Uint32Array, { triangles: t, positions: q }: ContactTree, contacts: Contacts): Uint8Array {
  const normals = clothNormals(positions, indices)
  const out = new Uint8Array(contacts.face.length)
  for (let i = 0; i < out.length; i++) {
    const f = contacts.face[i]
    const [a, b, c] = [t[f] * 3, t[f + 1] * 3, t[f + 2] * 3]
    const ex = q[b] - q[a], ey = q[b + 1] - q[a + 1], ez = q[b + 2] - q[a + 2]
    const fx = q[c] - q[a], fy = q[c + 1] - q[a + 1], fz = q[c + 2] - q[a + 2]
    out[i] = (ey * fz - ez * fy) * normals[i * 3] + (ez * fx - ex * fz) * normals[i * 3 + 1] + (ex * fy - ey * fx) * normals[i * 3 + 2] < 0 ? 1 : 0
  }
  return out
}

/** Turns a high boot into a low shoe, with a rounded edge around the new opening. */
function cutDown(sheet: Sheet, form: Form, height: number): Sheet {
  const at = (v: number) => {
    const [x, y, z] = [0, 1, 2].map((c) => sheet.positions[v * 3 + c])
    const ankle = form.world.p[x > 0 ? BONE.foot_l : BONE.foot_r]
    // the opening rises towards the tongue and the heel
    const ahead = z - ankle[2]
    const line = ankle[1] + height + (ahead > 0 ? 0.32 : 0.12) * Math.abs(ahead)
    return line - y
  }
  const low = cutAlong(sheet, Float32Array.from({ length: sheet.regions.length }, (_, v) => at(v)), '', null)
  const edge = low.blend.map(([a, b]) => a !== b)
  // laces and eyelets that the cut runs through go as a whole
  const { id, count } = weldVertices(low.positions)
  const root = Int32Array.from({ length: count }, (_, i) => i)
  const find = (i: number) => {
    while (root[i] !== i) i = root[i] = root[root[i]]
    return i
  }
  const trim = (v: number) => low.regions[v] === 'laces' || low.regions[v] === 'eyelets'
  for (let i = 0; i < low.indices.length; i += 3) for (const k of [1, 2]) if (trim(low.indices[i])) root[find(id[low.indices[i + k]])] = find(id[low.indices[i]])
  const torn = new Set(edge.flatMap((cut, v) => (cut && trim(v) ? [find(id[v])] : [])))
  // and so do the loose ends that hung from them
  const spans = new Map<number, number[]>()
  low.regions.forEach((region, v) => {
    if (region !== 'laces') return
    const box = spans.get(find(id[v])) ?? [9, -9, 9, -9, 9, -9]
    for (let c = 0; c < 3; c++) {
      box[c * 2] = Math.min(box[c * 2], low.positions[v * 3 + c])
      box[c * 2 + 1] = Math.max(box[c * 2 + 1], low.positions[v * 3 + c])
    }
    spans.set(find(id[v]), box)
  })
  for (const [piece, b] of spans) if (Math.hypot(b[1] - b[0], b[3] - b[2], b[5] - b[4]) < 0.02) torn.add(piece)
  low.regions = low.regions.map((region, v) => (trim(v) && torn.has(find(id[v])) ? 'torn' : region))
  return foldHems(low, { thick: 0.0028, deep: 0.014, skip: (v) => !edge[v] || (low.regions[v] !== 'canvas' && low.regions[v] !== 'tongue') })
}

async function sewCut(recipe: Recipe, source: CutSource, form: Form, k: Knobs): Promise<Tailored> {
  if (source.design === 'glasses') {
    // made to measure for the face, and as stiff as the head that wears them
    const made: Sheet = await cutGlasses(form, source.fit?.(k))
    const near = touch(made.positions, form.restTree)
    const { bones, weights } = weightCloth(made.positions, made.indices, near, form, { hang: 'hat' })
    return finish(made, bones, weights, form, near)
  }
  const cut = await cutDesign(source.design, form, source.fit?.(k))
  const wanted = new Set(recipe.parts.flatMap((p) => p.regions))
  let sheet: Sheet = pick(cut, (region) => wanted.has(region))
  if (source.low !== undefined) sheet = pick(cutDown(sheet, form, source.low), (region) => region !== 'torn')
  if (source.mend) mendRips(sheet, source.mend)
  squareUvs(sheet)
  const p = sheet.positions
  // ribbing, pockets and stitches keep lying on top of the cloth they are sewn to
  const over = new Set(source.over)
  if (source.neck) roundNeck(p, form, source.neck)
  let contacts = touch(p, form.fitTree)
  const inner = innerWall(p, sheet.indices, form.fitTree, contacts)
  // a stiff shoe keeps its shape, and the little that a wide foot reaches into it is hidden
  const stiff = source.hang === 'shoe'
  const top = Uint8Array.from(sheet.regions, (r) => (over.has(r) ? 1 : 0))
  const room = (base: number) => (v: number) => (stiff ? -1 : inner[v] ? base * 0.5 : top[v] ? base + 0.0014 : base)
  lift(p, contacts, form.fitTree, room(cut.clearance))
  const hang = source.hang ?? 'skin'
  const { bones, weights } = weightCloth(p, sheet.indices, contacts, form, { hang, smooth: hang === 'shoe' ? 2 : hang === 'skirt' ? 10 : 4, collar: !!source.collar?.length })
  let positions = unpose(p, bones, weights, form.matrices)
  if (source.shell?.length) {
    const shell = new Set(source.shell)
    const loose = Uint8Array.from(sheet.regions, (r) => (shell.has(r) ? 1 : 0))
    const isShell = (v: number) => loose[v] === 1
    contacts = follow(positions, form.restTree, contacts)
    restOnShoulders(positions, contacts, form, { points: form.rest, normals: form.restNormals }, isShell, 0.007, room(0.002))
    const { matrices, ...surface } = form.lowered
    const down = skinPositions(positions, bones, weights, matrices)
    restOnShoulders(down, follow(down, { triangles: form.plan.triangles, positions: surface.points }, contacts), form, surface, isShell, 0.006, room(0.002))
    positions = unpose(down, bones, weights, matrices)
  }
  contacts = touch(positions, form.restTree)
  lift(positions, contacts, form.restTree, room(Math.min(cut.clearance, 0.003)))
  if (tucked(recipe, k)) tuckIn(positions, contacts, form)
  return finish({ ...sheet, positions }, bones, weights, form, contacts)
}

const tucked = (recipe: Recipe, k: Knobs) => recipe.tuck !== undefined && (k.tuck || recipe.tuck) > 0

function finish(sheet: Sheet, bones: Uint16Array, weights: Float32Array, form: Form, contacts: Contacts): Tailored {
  const { positions, uvs, indices, regions, occlusion } = sheet
  const { ids, weights: bindWeights } = bind(form, contacts)
  return { regions, mesh: { positions, normals: clothNormals(positions, indices), uvs, indices, bones, weights, shade: occlusion, bindIds: ids, bindWeights } }
}

/** Value of an adjustment between two ends, with its middle. */
const blendKnob = ([low, middle, high]: [number, number, number], x: number) => (x < 0 ? middle + (middle - low) * Math.max(-1, x) : middle + (high - middle) * Math.min(1, x))

/** Knobs measured from the preset of a piece instead of from the middle. */
const shifted = (k: Knobs, preset: Knobs = {}): Knobs => {
  const out = { ...k }
  for (const [name, from] of Object.entries(preset)) {
    const x = k[name] ?? 0
    out[name] = x < 0 ? from + (from + 1) * x : from + (1 - from) * x
  }
  return out
}

const drafted = (name: string, form: Form, k: Knobs): Sheet => (name === 'skirt' ? skirtSheet(form, k) : name === 'beanie' ? beanieSheet(form, k) : name === 'cap' ? capSheet(form, k) : draftSheet(name, form, k))

/** Clothes that come in shape: moved to this body, eased, and hemmed. */
async function sewShaped(recipe: Recipe, source: FittedSource | DraftSource, form: Form, k: Knobs): Promise<Tailored> {
  let sheet: Sheet = source.kind === 'fitted' ? await fittedSheet(source.piece, form.base) : drafted(source.draft, form, shifted(k, source.preset))
  const wanted = new Set(recipe.parts.flatMap((part) => part.regions))
  if (sheet.regions.some((region) => !wanted.has(region))) sheet = pick(sheet, (region) => wanted.has(region))
  const hang = source.hang ?? 'skin'
  // what is tucked in keeps its own length, nobody sees the rest
  if (source.kind === 'fitted' && source.drop && !tucked(recipe, k)) sheet = letDown(sheet, blendKnob(source.drop, k.length ?? 0), source.pinched)
  if (source.kind === 'draft') squareUvs(sheet)
  else if (source.refold) sheet = withoutInside(sheet, innerWall(sheet.positions, sheet.indices, form.bareTree, touch(sheet.positions, form.bareTree)))
  if (source.kind === 'fitted' && source.level) sheet = levelLegs(sheet)
  if (source.kind === 'fitted' && source.crop) {
    const { thigh_l: hip, foot_l: ankle } = form.rig.joints
    const end = hip[1] + (ankle[1] - hip[1]) * blendKnob(source.crop, k.length ?? 0)
    sheet = cutAlong(sheet, Float32Array.from({ length: sheet.regions.length }, (_, v) => sheet.positions[v * 3 + 1] - end), '', null)
  }
  const p = sheet.positions
  if (source.kind === 'fitted' && source.length) {
    const from = form.rig.joints.thigh_l[1]
    const x = Math.max(-1, Math.min(1, k.length ?? 0))
    const f = x < 0 ? 1 - (1 - source.length[0]) * -x : 1 + (source.length[1] - 1) * x
    for (let i = 1; i < p.length; i += 3) if (p[i] < from) p[i] = from + (p[i] - from) * f
  }
  const ease = source.kind === 'draft' ? 0 : (source.loose ?? 0.004) + (k.ease ?? 0) * (source.ease ?? 0.012)
  if (ease) {
    const normals = clothNormals(p, sheet.indices)
    // both sides of a sewn edge move alike, or the seam would open
    const weld = weldVertices(p)
    const move = new Float32Array(weld.count * 3)
    for (let i = 0; i < p.length; i++) move[weld.id[Math.floor(i / 3)] * 3 + (i % 3)] += normals[i]
    for (let i = 0; i < p.length; i += 3) {
      const m = weld.id[i / 3] * 3
      const l = Math.hypot(move[m], move[m + 1], move[m + 2]) || 1
      for (let c = 0; c < 3; c++) p[i + c] += (move[m + c] / l) * ease
    }
  }
  let contacts = touch(p, form.restTree)
  if (hang !== 'hat' && hang !== 'shoe') {
    const inner = innerWall(p, sheet.indices, form.restTree, contacts)
    const room = (source.kind === 'fitted' ? source.room : undefined) ?? 0.0045
    const over = new Set(source.kind === 'fitted' ? source.over : [])
    const { regions } = sheet
    contacts = settle(p, sheet.indices, form.restTree, (v) => (inner[v] ? room * 0.35 : room) + (over.has(regions[v]) ? 0.0055 : 0), contacts)
    if (recipe.slot !== 'bottom') spanSeat(p, form)
  }
  if (tucked(recipe, k)) tuckIn(p, contacts, form)
  const turned = innerWall(p, sheet.indices, form.restTree, contacts)
  const outside = sheet
  sheet = foldHems(sheet, { ...(hang === 'shoe' ? { thick: 0.0025, deep: 0.02 } : {}), skip: (v) => turned[v] === 1 })
  contacts = touch(sheet.positions, form.restTree)
  // a lip turned in at a tight cuff stays above the skin, and so do socks everywhere
  const [sewn, sock] = [outside.regions.length, source.kind === 'draft' && hang === 'shoe']
  if (hang !== 'hat') lift(sheet.positions, contacts, form.restTree, (v) => (hang !== 'shoe' && (v >= sewn || turned[v]) ? 0.0006 : sock ? 0.0008 : -1))
  const { bones, weights } = weightCloth(sheet.positions, sheet.indices, contacts, form, { hang, smooth: hang === 'shoe' ? 2 : hang === 'skirt' ? 10 : ((source.kind === 'fitted' ? source.smooth : undefined) ?? 4) })
  line(sheet, outside, bones, weights)
  const tailored = finish(sheet, bones, weights, form, contacts)
  if (source.kind === 'fitted') {
    const { upperarm_l: shoulder, hand_l: hand, thigh_l: hip, foot_l: ankle, spine_03: chest, pelvis } = form.rig.joints
    const side = (p: Vec3, x: number): Vec3 => [x > 0 ? p[0] : -p[0], p[1], p[2]]
    const arm = new Float32Array(sheet.regions.length)
    for (let i = 0; i < bones.length; i++) if (ARM.has(bones[i])) arm[i >> 2] += weights[i]
    tailored.mesh.threads = threadsOf(sheet.positions, sheet.indices, arm, ([x, y], share) =>
      share > 0.5 ? [side(shoulder, x), side(hand, x), 0.058] : y < hip[1] && Math.abs(x) > 0.04 ? [side(hip, x), side(ankle, x), 0.085] : [chest, [chest[0], pelvis[1], chest[2]], 0.155])
  }
  return tailored
}

/** Turned-in hems bend exactly like the cloth in front of them, so that they never come through it. */
export function line(sheet: Sheet, outside: Sheet, bones: Uint16Array, weights: Float32Array): void {
  const first = outside.regions.length
  const tree = contactTree(outside.positions, outside.indices)
  const p = sheet.positions
  for (let v = first; v < sheet.regions.length; v++) {
    if (!tree.closest(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], 0.05)) continue
    const share = [1 - tree.u - tree.v, tree.u, tree.v]
    const sum = new Map<number, number>()
    for (let c = 0; c < 3; c++) {
      const from = outside.indices[tree.face + c] * 4
      for (let k = 0; k < 4; k++) if (weights[from + k]) sum.set(bones[from + k], (sum.get(bones[from + k]) ?? 0) + weights[from + k] * share[c])
    }
    const top = [...sum].sort((a, b) => b[1] - a[1]).slice(0, 4)
    const total = top.reduce((s, [, w]) => s + w, 0) || 1
    for (let k = 0; k < 4; k++) {
      bones[v * 4 + k] = top[k]?.[0] ?? 0
      weights[v * 4 + k] = (top[k]?.[1] ?? 0) / total
    }
  }
}

/** Shifts a colour lighter (above 0) or darker (below 0). */
export function toned(color: Hex, tone = 0): Hex {
  if (!tone) return color
  const n = parseInt(color.slice(1), 16)
  const shift = (v: number) => Math.round(tone < 0 ? v * (1 + tone) : v + (255 - v) * tone)
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => shift(v).toString(16).padStart(2, '0')).join('')}`
}

/** Splits a tailored mesh into the parts of its recipe, in their default look. */
function splitParts(recipe: Recipe, { mesh, regions }: Tailored): GarmentPart[] {
  const owner = new Map<string, number>()
  recipe.parts.forEach((part, i) => part.regions.forEach((r) => owner.set(r, i)))
  const lists: number[][] = recipe.parts.map(() => [])
  for (let i = 0; i < mesh.indices.length; i += 3) lists[owner.get(regions[mesh.indices[i]]) ?? 0].push(mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2])
  return recipe.parts.flatMap((part, i) => {
    if (!lists[i].length) return []
    const piece = extract(mesh, lists[i])
    const cloth = clothOf(part.fabric)
    return [{ id: partId(recipe, i), label: recipe.slots.find((s) => s.id === part.slot)?.label ?? part.slot, mesh: piece, fabric: { ...cloth, scale: cloth.scale * metresPerUv(piece) }, color: '#808080', twoSided: recipe.twoSided ?? true }]
  })
}

/** Parts that share a colour get numbered ids, so that each part can be told apart. */
const partId = (recipe: Recipe, i: number) => {
  const before = recipe.parts.slice(0, i).filter((p) => p.slot === recipe.parts[i].slot).length
  return before ? `${recipe.parts[i].slot}-${before + 1}` : recipe.parts[i].slot
}

/** Applies the fabric, colours and pictures of an item to a cut garment. The meshes are shared, not copied. */
export function style(garment: FittedGarment, item: OutfitItem, maps: SurfaceMaps | null): FittedGarment {
  const recipe = RECIPE.get(garment.id)
  if (!recipe) return garment
  const byId = new Map(recipe.parts.map((part, i) => [partId(recipe, i), part]))
  return {
    ...garment,
    parts: garment.parts.map((part) => {
      const plan = byId.get(part.id)
      if (!plan) return part
      const color = toned(item.colors[plan.slot] ?? recipe.slots.find((s) => s.id === plan.slot)?.color ?? '#808080', plan.tone)
      const cloth = clothOf(plan.main && item.fabric ? item.fabric : plan.fabric, item.colors, color)
      return { ...part, color, fabric: { ...cloth, scale: cloth.scale * metresPerUv(part.mesh) }, ...(maps ? { maps } : {}) }
    }),
  }
}

/** Tucked tops lie below trousers and skirts, all others where the recipe puts them. */
export function layerOf(item: OutfitItem): number {
  const recipe = RECIPE.get(item.garment)
  if (!recipe) throw new Error(`There is no garment called "${item.garment}"`)
  return tucked(recipe, knobs(item)) ? Math.min(12, recipe.layer) : recipe.layer
}

export async function buildGarment(item: OutfitItem, form: Form): Promise<FittedGarment> {
  const recipe = RECIPE.get(item.garment)
  if (!recipe) throw new Error(`There is no garment called "${item.garment}"`)
  const { source } = recipe
  const tailored = source.kind === 'cut' ? await sewCut(recipe, source, form, knobs(item)) : await sewShaped(recipe, source, form, knobs(item))
  let parts = splitParts(recipe, tailored)
  const over = new Set(source.kind === 'fitted' ? source.over : [])
  if (over.size) {
    // the shirt that belongs to a suit lies below its jacket like any other shirt
    const whole = { id: recipe.id, slot: recipe.slot, layer: 0, hides: new Uint8Array(0), covers: { top: false, bottom: false } }
    const names = new Map(recipe.parts.map((part, i) => [partId(recipe, i), part.regions]))
    const isOver = (part: GarmentPart) => names.get(part.id)?.some((region) => over.has(region)) ?? false
    const outside = { ...whole, parts: parts.filter(isOver) }
    const inside = press({ ...whole, parts: parts.filter((part) => !isOver(part)) }, [outside], form.base)
    parts = parts.map((part) => inside.parts.find((p) => p.id === part.id) ?? part)
  }
  return {
    id: recipe.id,
    slot: recipe.slot,
    layer: layerOf(item),
    parts,
    // a foot too big for its shoe must not show through the leather
    // the face stays visible behind glasses
    hides: recipe.slot === 'glasses' ? new Uint8Array(SKIN_VERTS) : hiddenSkin(form, parts.map((p) => p.mesh), 0.045, 2, recipe.slot === 'shoes' ? 0.03 : 0),
    covers: { top: recipe.covers?.top ?? false, bottom: recipe.covers?.bottom ?? false },
  }
}

