/**
 * Hair alone, for quick rounds: hair.ts keys... takes the stored scan <BASE>_<key>.bin (default pc), grows its hair and
 * beard again with the code in src/hair and writes <NAME>_<key>.pack (default "hair"). The input of the hair step is
 * kept in input_<key>.bin; FRESH=1 measures it again (needed after changes in src/fit).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { strandsFromPhoto } from '@/hair/fromPhoto'
import { packScan } from '@/project/scan'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const model = await loadBody()
for (const key of process.argv.slice(2)) {
  const file = `${S}/lab/input_${key}.bin`
  let input: any
  if (process.env.FRESH !== '1' && existsSync(file)) input = deserialize(readFileSync(file))
  else {
    const reading = await loadReading(key); reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) }
    const b = new ScanBuilder({ model, suit: null as any, skins: [], loadSkin: null as any }, reading, { height: null, frame: null }) as any
    const fit = `${S}/lab/fit_${key}.bin`
    if (existsSync(fit)) b.fit = () => deserialize(readFileSync(fit))
    b.shape(marksOf(reading).tapes)
    input = { head: b.body.head, body: b.body.body, posed: b.body.own.posed, rest: b.body.own.rest, matrices: b.body.state.matrices, light: b.light.light }
    writeFileSync(file, serialize(input))
  }
  const t = performance.now(), { hair, beard } = strandsFromPhoto({ model, ...input }, { strands: 48000 })
  console.log(key, 'hair', hair?.count, 'beard', beard?.count, ((performance.now() - t) / 1000).toFixed(1), 's')
  const { scan } = deserialize(readFileSync(`${S}/lab/${process.env.BASE ?? 'pc'}_${key}.bin`))
  writeFileSync(`${S}/lab/${process.env.NAME ?? 'hair'}_${key}.pack`, await packScan({ ...scan, hair, beard }))
}
