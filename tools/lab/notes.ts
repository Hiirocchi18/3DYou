/** notes.ts packs...: notes and garments of scans */
import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { S } from './lib'
for (const n of process.argv.slice(2)) {
  const { scan } = deserialize(readFileSync(`${S}/lab/${n}.bin`))
  console.log(n, '| notes', scan.notes.join(' ') || '-', '| garments', scan.garments.map((g: any) => g.id.replace('photo:', '')).join(' '))
}
