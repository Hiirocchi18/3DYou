/** Hair meshes of MakeHuman (CC0), turned into guides with Mesh2Hair (MIT). */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HairPiece } from '@/hair/fromMesh'
import type { Bed } from '@/hair/grow'
import type { ImageCoder } from '../browser'
import { SOURCES } from '../makehuman'
import { fitClo, readClo, readCloMaterial, readCloMesh, type Clo } from '../mhclo'

export const HAIR = `${SOURCES}/makehuman-assets/hair`

/** Some of these files name their material between "verts" and the vertices, where the reader does not expect it. */
function readHair(path: string): Clo {
  const lines = readFileSync(path, 'utf8').split('\n')
  const verts = lines.findIndex((l) => /^verts\b/.test(l))
  const first = lines.findIndex((l, i) => i > verts && /^\s*\d/.test(l))
  const folder = mkdtempSync(join(tmpdir(), 'hair-'))
  try {
    const file = join(folder, 'hair.mhclo')
    writeFileSync(file, [...lines.slice(0, verts), ...lines.slice(verts + 1, first), lines[verts], ...lines.slice(first)].join('\n'))
    return { ...readClo(file), path }
  } finally {
    rmSync(folder, { recursive: true })
  }
}

/** One of the hair meshes in place on the body. */
export async function hairPiece(name: string, bed: Bed, coder: ImageCoder): Promise<HairPiece> {
  const clo = readHair(`${HAIR}/${name}/${name}.mhclo`)
  if (!clo.notes.some((n) => /CC0/.test(n)) && !/CC0/.test(readFileSync(clo.path, 'utf8'))) throw new Error(`${name} is not marked as CC0`)
  const mesh = readCloMesh(clo)
  const placed = fitClo(clo, bed.rest, bed.rest, 10)
  if (placed.length !== mesh.positions.length) throw new Error(`${name}: ${placed.length} coordinates for ${mesh.positions.length}`)
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const known = new Map<string, number>()
  for (const { faces, uvs: corners } of mesh.groups.values())
    faces.forEach((face, f) => {
      const ids = face.map((v, k) => {
        const t = corners[f][k]
        const key = `${v}/${t}`
        let id = known.get(key)
        if (id === undefined) {
          known.set(key, (id = positions.length / 3))
          positions.push(placed[v * 3], placed[v * 3 + 1], placed[v * 3 + 2])
          uvs.push(mesh.uvs[t * 2] ?? 0, mesh.uvs[t * 2 + 1] ?? 0)
        }
        return id
      })
      for (let k = 2; k < ids.length; k++) indices.push(ids[0], ids[k - 1], ids[k])
    })
  const image = await coder.read(readCloMaterial(clo).diffuseTexture, 1024)
  const row = image.width * 4
  const data = new Uint8Array(image.data.length)
  for (let y = 0; y < image.height; y++) data.set(image.data.subarray(y * row, (y + 1) * row), (image.height - 1 - y) * row)
  return { positions: Float32Array.from(positions), uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices), picture: { width: image.width, height: image.height, data }, color: [1, 1, 1] }
}
