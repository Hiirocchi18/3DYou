import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Obj } from '../makehuman'
import { readClo, readCloMesh, type Clo } from '../mhclo'

/** Reads an outfit. One file has header lines inside its vertex list, which would end the list too early. */
export function readOutfit(path: string): { clo: Clo; mesh: Obj } {
  const lines = readFileSync(path, 'utf8').split('\n')
  const header = lines.filter((l) => /^(material|vertexboneweights_file)\s/.test(l.trim()))
  const at = lines.findIndex((l) => l.trim().startsWith('verts'))
  const folder = mkdtempSync(join(tmpdir(), 'outfit-'))
  try {
    const copy = join(folder, 'outfit.mhclo')
    writeFileSync(copy, [...header, ...lines.slice(at).filter((l) => !header.includes(l)), ...lines.slice(0, at).filter((l) => !header.includes(l))].join('\n'))
    const clo: Clo = { ...readClo(copy), path }
    const mesh = readCloMesh(clo)
    if (clo.ids.length !== mesh.positions.length) throw new Error(`${path}: ${clo.ids.length / 3} bindings for ${mesh.positions.length / 3} vertices`)
    return { clo, mesh }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
