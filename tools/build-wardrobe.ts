/**
 * Turns the CC0 clothes of MakeHuman into small packs for the browser: quads, binding to the base mesh, and
 * pictures cropped to the parts in use. Usage: tsx --tsconfig tsconfig.test.json tools/build-wardrobe.ts [id …]
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { writePack } from '@/core/pack'
import type { FittedData } from '@/wardrobe/fitted'
import { ImageCoder, type Pixels } from './lib/browser'
import { SOURCES } from './lib/makehuman'
import { readCloMaterial } from './lib/mhclo'
import { bake } from './lib/wardrobe/bake'
import { islandsOf } from './lib/wardrobe/islands'
import { PIECES } from './lib/wardrobe/pieces'
import { readOutfit } from './lib/wardrobe/read'

const OUT = 'public/assets/wardrobe'
const wanted = new Set(process.argv.slice(2))
mkdirSync(OUT, { recursive: true })
const coder = await ImageCoder.open()
try {
  for (const piece of PIECES) {
    if (wanted.size && !wanted.has(piece.id)) continue
    const { clo, mesh } = readOutfit(`${SOURCES}/makehuman-assets/clothes/${piece.source}/${piece.source}.mhclo`)
    const { quads, uvQuads } = islandsOf.corners(mesh)
    const { islandOf, islands } = islandsOf(mesh, quads, uvQuads)
    const names = Object.keys(piece.paint)
    const keep: number[] = []
    const part: number[] = []
    for (let f = 0; f < quads.length / 4; f++) {
      const name = piece.part(islands[islandOf[f]])
      if (name === null) continue
      const at = names.indexOf(name)
      if (at < 0) throw new Error(`${piece.id}: part ${name} has no paint`)
      keep.push(f)
      part.push(at)
    }
    if (!keep.length) throw new Error(`${piece.id}: no faces selected`)
    // vertices and texture corners in use, renumbered
    const renumber = (source: number[]) => {
      const map = new Map<number, number>()
      const list = keep.flatMap((f) => source.slice(f * 4, f * 4 + 4)).map((v) => {
        if (!map.has(v)) map.set(v, map.size)
        return map.get(v)!
      })
      return { list, from: [...map.keys()] }
    }
    const v = renumber(quads)
    const t = renumber(uvQuads)
    const uvs = t.from.flatMap((i) => [mesh.uvs[i * 2], mesh.uvs[i * 2 + 1]])
    const lo = [0, 1].map((c) => Math.max(0, Math.min(...uvs.filter((_, i) => i % 2 === c)) - 0.004))
    const hi = [0, 1].map((c) => Math.min(1, Math.max(...uvs.filter((_, i) => i % 2 === c)) + 0.004))
    const cropped = uvs.map((x, i) => (Math.min(1, Math.max(0, x)) - lo[i % 2]) / (hi[i % 2] - lo[i % 2]))

    const files = readCloMaterial(clo)
    const read = (name: string): Promise<Pixels> | null => (files[name] && existsSync(files[name]) ? coder.read(files[name]) : null)
    const baked = bake({ color: await read('diffuseTexture'), normal: await read('normalmapTexture'), shade: await read('aomapTexture'), quads: t.list, uvs: cropped, part, paints: names.map((n) => piece.paint[n]), crop: { lo, hi }, size: piece.size ?? 1024, bared: piece.bared })
    let bytes = 0
    const save = (file: string, data: Uint8Array) => {
      writeFileSync(`${OUT}/${file}`, data)
      bytes += data.length
    }
    if (baked.color) save(`${piece.id}.color.webp`, await coder.webp(baked.color, 0.8))
    if (baked.relief) save(`${piece.id}.relief.webp`, await coder.webp(baked.relief, 0.84))

    const data: FittedData = { parts: names, scale: clo.scale.map((s) => (s ? [s.a, s.b, s.size / 10] : null)), color: !!baked.color, relief: !!baked.relief }
    const pack = writePack(data, {
      quads: Uint16Array.from(v.list),
      uvQuads: Uint16Array.from(t.list),
      uvs: Uint16Array.from(cropped, (x) => Math.round(x * 65535)),
      part: Uint8Array.from(part),
      ids: Uint16Array.from(v.from.flatMap((i) => clo.ids.slice(i * 3, i * 3 + 3))),
      weights: Int16Array.from(v.from.flatMap((i) => clo.weights.slice(i * 3, i * 3 + 3)), (w) => Math.round(w * 8192)),
      offsets: Int16Array.from(v.from.flatMap((i) => clo.offsets.slice(i * 3, i * 3 + 3)), (o) => Math.round(o * 1e4)),
    })
    save(`${piece.id}.pack`, gzipSync(pack, { level: 9 }))
    console.log(piece.id.padEnd(18), String(v.from.length).padStart(5), 'vertices', (bytes / 1024).toFixed(0).padStart(5), 'kB', names.map((n, i) => `${n}:${part.filter((p) => p === i).length}`).join(' '))
  }
} finally {
  await coder.close()
}
