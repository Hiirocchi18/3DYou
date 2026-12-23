/** Wavefront OBJ with its materials and pictures in one zip: understood by practically every 3D program. */
import { zipSync } from 'fflate'
import type { Model } from './model'
import { Lines, meanTone, metre, plainName, posed, srgb, unit } from './posed'

export async function writeObj(model: Model, check: () => void = () => undefined): Promise<Blob> {
  const { images, materials, meshes } = model
  const files = images.map(({ name, mime }, i) => `textures/${i + 1}_${plainName(name)}.${mime === 'image/png' ? 'png' : 'jpg'}`)
  const names = materials.map(({ name }, i) => `${i + 1}_${plainName(name)}`)
  const tones = new Map<number, [number, number, number]>()
  for (const mesh of meshes) if (!tones.has(mesh.material)) tones.set(mesh.material, meanTone(mesh))

  const mtl = new Lines()
  materials.forEach((m, i) => {
    const tone = tones.get(i) ?? [1, 1, 1]
    mtl.add(`newmtl ${names[i]}`)
    mtl.add(`Kd ${[0, 1, 2].map((c) => unit(srgb(Math.min(1, m.color[c] * tone[c])))).join(' ')}`)
    mtl.add('Ka 0 0 0')
    mtl.add(`Ks ${m.metalness > 0.5 ? '0.6 0.6 0.6' : '0.04 0.04 0.04'}`)
    mtl.add(`Ns ${Math.round(2 / Math.max(0.05, m.roughness) ** 4)}`)
    // newer programs read these physical values
    mtl.add(`Pr ${unit(m.roughness)}`)
    mtl.add(`Pm ${unit(m.metalness)}`)
    mtl.add(`d ${unit(m.color[3])}`)
    if (m.colorMap !== null) mtl.add(`map_Kd ${files[m.colorMap]}`)
    if (m.colorMap !== null && m.alpha !== 'opaque') mtl.add(`map_d -imfchan m ${files[m.colorMap]}`)
    if (m.normalMap !== null) mtl.add(`norm ${files[m.normalMap]}`)
    mtl.add('')
  })

  const obj = new Lines()
  obj.add('# Units: metres. Y points up.')
  obj.add('mtllib avatar.mtl')
  let [first, firstUv] = [1, 1]
  for (const mesh of meshes) {
    check()
    const { positions, normals } = posed(model, mesh)
    obj.add(`o ${plainName(mesh.name)}`)
    for (let i = 0; i < positions.length; i += 3) obj.add(`v ${metre(positions[i])} ${metre(positions[i + 1])} ${metre(positions[i + 2])}`)
    if (mesh.uvs) for (let i = 0; i < mesh.uvs.length; i += 2) obj.add(`vt ${metre(mesh.uvs[i])} ${metre(mesh.uvs[i + 1])}`)
    for (let i = 0; i < normals.length; i += 3) obj.add(`vn ${unit(normals[i])} ${unit(normals[i + 1])} ${unit(normals[i + 2])}`)
    obj.add(`usemtl ${names[mesh.material]}`)
    obj.add('s 1')
    const corner = (v: number) => (mesh.uvs ? `${first + v}/${firstUv + v}/${first + v}` : `${first + v}//${first + v}`)
    const { indices } = mesh
    for (let t = 0; t < indices.length; t += 3) obj.add(`f ${corner(indices[t])} ${corner(indices[t + 1])} ${corner(indices[t + 2])}`)
    first += positions.length / 3
    if (mesh.uvs) firstUv += mesh.uvs.length / 2
  }
  check()
  const zip = zipSync({
    'avatar.obj': [await obj.bytes(), { level: 5 }],
    'avatar.mtl': await mtl.bytes(),
    ...Object.fromEntries(images.map(({ bytes }, i) => [files[i], [bytes, { level: 0 }] as [Uint8Array, { level: 0 }]])),
  })
  return new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
}
