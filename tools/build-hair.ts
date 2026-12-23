/**
 * Builds public/assets/hair: guides of the catalogue's styles that do not grow from a recipe. Run with
 *
 *   npx tsx --tsconfig tsconfig.test.json tools/build-hair.ts [style ...]
 *
 * and then `tools/lib/hair/thumbnails.ts` for the pictures. The sources are Humanoit's hair designer (MIT,
 * vendor/humanoit/hair) and hair meshes of MakeHuman (CC0) that Mesh2Hair (MIT, vendor/mesh2hair) turns into
 * strands. Both are laid onto the average head here.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { BodyModel } from '@/body/BodyModel'
import { readPack, writePack } from '@/core/pack'
import { BodyField } from '@/hair/field'
import { guidesFromMesh } from '@/hair/fromMesh'
import type { Bed } from '@/hair/grow'
import { Scalp } from '@/hair/scalp'
import { packTufts } from '@/hair/tufts'
import { ImageCoder } from './lib/browser'
import { DESIGNS } from './lib/hair/designs'
import { humanoitGuides } from './lib/hair/humanoit'
import { hairPiece } from './lib/hair/makehuman'
import { rooted } from './lib/hair/rooted'

const OUT = 'public/assets/hair'
const ids = process.argv.slice(2)
for (const id of ids) if (!DESIGNS[id]) throw new Error(`Unknown style ${id}. Known: ${Object.keys(DESIGNS).join(', ')}`)

const model = new BodyModel(await readPack(new Uint8Array(readFileSync('public/assets/body.pack')).buffer))
const scalp = new Scalp(model)
const bed: Bed = { scalp, rest: scalp.average, field: BodyField.build(model, scalp.average) }
mkdirSync(OUT, { recursive: true })
let coder: ImageCoder | null = null
try {
  for (const id of ids.length ? ids : Object.keys(DESIGNS)) {
    const { source, guides: wanted, tuft } = DESIGNS[id]
    const start = performance.now()
    let made
    if (typeof source === 'string') {
      coder ??= await ImageCoder.open()
      made = guidesFromMesh([await hairPiece(source, bed, coder)], bed, { guides: wanted })
    } else made = rooted(humanoitGuides(source, bed, wanted), bed)
    const { data, arrays } = packTufts(made.guides, made.roots, tuft)
    const file = gzipSync(writePack(data, arrays), { level: 9 })
    writeFileSync(`${OUT}/${id}.pack`, file)
    console.log(id, made.roots.length / 3, 'guides', Math.round(file.length / 1024), 'kB', Math.round(performance.now() - start), 'ms')
  }
} finally {
  await coder?.close()
}
