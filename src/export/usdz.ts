/** USDZ for looking at the avatar in the room on Apple devices. A still figure: the viewer there plays no face or clips of ours. */
import { zipSync, strToU8, type Zippable } from 'fflate'
import type { Model, ModelMaterial } from './model'
import { Lines, meanTone, metre, plainName, posed, unit } from './posed'

const triple = (a: ArrayLike<number>, i: number, print: (x: number) => string) => `(${print(a[i])}, ${print(a[i + 1])}, ${print(a[i + 2])})`

function list(out: Lines, head: string, count: number, item: (i: number) => string, tail = ']'): void {
  out.add(`${head} = [`)
  let row: string[] = []
  for (let i = 0; i < count; i++) {
    row.push(item(i))
    if (row.length === 64 || i === count - 1) {
      out.add(row.join(', ') + (i === count - 1 ? '' : ','))
      row = []
    }
  }
  out.add(tail)
}

function writeMaterial(out: Lines, name: string, m: ModelMaterial, tone: [number, number, number], files: string[]): void {
  const path = `/Avatar/Materials/${name}`
  const tint = [0, 1, 2].map((c) => unit(Math.min(1, m.color[c] * tone[c])))
  const texture = (id: string, file: string, space: string, outputs: string[], extra: string[] = []) => {
    out.add(`def Shader "${id}" {`)
    out.add('uniform token info:id = "UsdUVTexture"')
    out.add(`asset inputs:file = @${file}@`)
    out.add(`float2 inputs:st.connect = <${path}/Uv.outputs:result>`)
    out.add(`token inputs:sourceColorSpace = "${space}"`)
    out.add('token inputs:wrapS = "clamp"')
    out.add('token inputs:wrapT = "clamp"')
    for (const row of [...extra, ...outputs]) out.add(row)
    out.add('}')
  }
  out.add(`def Material "${name}" {`)
  out.add('def Shader "Surface" {')
  out.add('uniform token info:id = "UsdPreviewSurface"')
  out.add('int inputs:useSpecularWorkflow = 0')
  out.add(m.colorMap === null ? `color3f inputs:diffuseColor = (${tint.join(', ')})` : `color3f inputs:diffuseColor.connect = <${path}/Colour.outputs:rgb>`)
  if (m.normalMap !== null) out.add(`normal3f inputs:normal.connect = <${path}/Relief.outputs:rgb>`)
  if (m.surfaceMap !== null) {
    out.add(`float inputs:roughness.connect = <${path}/Gloss.outputs:g>`)
    out.add(`float inputs:occlusion.connect = <${path}/Gloss.outputs:r>`)
  } else out.add(`float inputs:roughness = ${unit(m.roughness)}`)
  out.add(`float inputs:metallic = ${unit(m.metalness)}`)
  if (m.coat) {
    out.add(`float inputs:clearcoat = ${unit(m.coat[0])}`)
    out.add(`float inputs:clearcoatRoughness = ${unit(m.coat[1])}`)
  }
  if (m.alpha !== 'opaque') {
    out.add(m.colorMap === null || m.color[3] < 1 ? `float inputs:opacity = ${unit(m.color[3])}` : `float inputs:opacity.connect = <${path}/Colour.outputs:a>`)
    if (m.alpha === 'mask') out.add('float inputs:opacityThreshold = 0.5')
  }
  out.add('token outputs:surface')
  out.add('}')
  out.add('def Shader "Uv" {')
  out.add('uniform token info:id = "UsdPrimvarReader_float2"')
  out.add('string inputs:varname = "st"')
  out.add('float2 outputs:result')
  out.add('}')
  if (m.colorMap !== null) texture('Colour', files[m.colorMap], 'sRGB', ['float3 outputs:rgb', 'float outputs:a'], [`float4 inputs:scale = (${tint.join(', ')}, 1)`])
  if (m.normalMap !== null) texture('Relief', files[m.normalMap], 'raw', ['float3 outputs:rgb'], ['float4 inputs:scale = (2, 2, 2, 1)', 'float4 inputs:bias = (-1, -1, -1, 0)'])
  if (m.surfaceMap !== null) texture('Gloss', files[m.surfaceMap], 'raw', ['float outputs:r', 'float outputs:g'])
  out.add(`token outputs:surface.connect = <${path}/Surface.outputs:surface>`)
  out.add('}')
}

/** Every file in the package has to start at a multiple of 64 bytes and must not be compressed. */
export function packAligned(files: [name: string, bytes: Uint8Array][]): Uint8Array<ArrayBuffer> {
  const entries: Zippable = {}
  let at = 0
  for (const [name, bytes] of files) {
    const head = 30 + strToU8(name).length
    // an extra field has four bytes of its own before its content
    const pad = (64 - ((at + head + 4) % 64)) % 64
    entries[name] = [bytes, { level: 0, extra: { 0x1986: new Uint8Array(pad) } }]
    at += head + 4 + pad + bytes.length
  }
  return zipSync(entries) as Uint8Array<ArrayBuffer>
}

export async function writeUsdz(model: Model, check: () => void = () => undefined): Promise<Blob> {
  const { images, materials, meshes } = model
  const files = images.map(({ name, mime }, i) => `textures/${i + 1}_${plainName(name)}.${mime === 'image/png' ? 'png' : 'jpg'}`)
  const names = materials.map(({ name }, i) => `M${i + 1}_${plainName(name)}`)
  const tones = new Map<number, [number, number, number]>()
  for (const mesh of meshes) if (!tones.has(mesh.material)) tones.set(mesh.material, meanTone(mesh))
  const out = new Lines()
  for (const row of ['#usda 1.0', '(', 'defaultPrim = "Avatar"', 'metersPerUnit = 1', 'upAxis = "Y"', ')', 'def Xform "Avatar" (', 'assetInfo = { string name = "Avatar" }', 'kind = "component"', ') {', 'def Scope "Materials" {']) out.add(row)
  materials.forEach((m, i) => writeMaterial(out, names[i], m, tones.get(i) ?? [1, 1, 1], files))
  out.add('}')
  for (const [i, mesh] of meshes.entries()) {
    check()
    const { positions, normals } = posed(model, mesh)
    const { indices, uvs } = mesh
    const low = [Infinity, Infinity, Infinity]
    const high = [-Infinity, -Infinity, -Infinity]
    for (let k = 0; k < positions.length; k++) {
      low[k % 3] = Math.min(low[k % 3], positions[k])
      high[k % 3] = Math.max(high[k % 3], positions[k])
    }
    out.add(`def Mesh "P${i + 1}_${plainName(mesh.name)}" (`)
    out.add('prepend apiSchemas = ["MaterialBindingAPI"]')
    out.add(') {')
    out.add('uniform token subdivisionScheme = "none"')
    out.add(`uniform bool doubleSided = ${materials[mesh.material].twoSided ? 1 : 0}`)
    out.add(`float3[] extent = [${triple(low, 0, metre)}, ${triple(high, 0, metre)}]`)
    list(out, 'int[] faceVertexCounts', indices.length / 3, () => '3')
    list(out, 'int[] faceVertexIndices', indices.length, (k) => String(indices[k]))
    list(out, 'point3f[] points', positions.length / 3, (k) => triple(positions, k * 3, metre))
    list(out, 'normal3f[] normals', normals.length / 3, (k) => triple(normals, k * 3, unit), '] (interpolation = "vertex")')
    if (uvs) list(out, 'texCoord2f[] primvars:st', uvs.length / 2, (k) => `(${metre(uvs[k * 2])}, ${metre(uvs[k * 2 + 1])})`, '] (interpolation = "vertex")')
    out.add(`rel material:binding = </Avatar/Materials/${names[mesh.material]}>`)
    out.add('}')
  }
  out.add('}')
  check()
  // the scene has to be the first file
  return new Blob([packAligned([['avatar.usda', await out.bytes()], ...images.map(({ bytes }, i): [string, Uint8Array] => [files[i], bytes])])], { type: 'model/vnd.usdz+zip' })
}
