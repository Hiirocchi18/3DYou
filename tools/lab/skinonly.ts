/**
 * Skin alone, for quick rounds: BASE=n6 FIT=n6_ NAME=sk skinonly.ts keys... takes the finished scans <BASE>_<key>.bin, paints their skin again with
 * the code as it is and writes <NAME>_<key>.pack. What the shape step found is kept in <FIT>shaped_<key>.bin; FRESH=1 measures it again.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { deserialize, serialize } from 'node:v8'
import { packScan } from '@/project/scan'
import { ScanBuilder } from '@/scan/build'
import { marksOf } from '@/scan/marks'
import { loadBody, loadReading, S } from './lib'
import { raw } from './stage'
const { BASE = 'n6', FIT = 'n6_', NAME = 'sk', FRESH } = process.env, model = await loadBody()
const skins = JSON.parse(readFileSync('/home/user/3DYou/public/assets/skins/skins.json', 'utf8'))
for (const key of process.argv.slice(2)) {
  let t = performance.now(); const lap = (n: string) => { console.log(key, n, ((performance.now() - t) / 1000).toFixed(1), 's'); t = performance.now() }
  const reading = await loadReading(key), { scan: base } = deserialize(readFileSync(`${S}/lab/${BASE}_${key}.bin`))
  reading.detail = { x: 0, y: 0, scale: 1, image: raw(key) } as any
  const b: any = new ScanBuilder({ model, suit: null as any, skins, loadSkin: async (f: string) => raw(f.match(/skin-\d+/)![0]) }, reading, { height: null, frame: null })
  const file = `${S}/lab/${FIT}shaped_${key}.bin`
  if (FRESH !== '1' && existsSync(file)) Object.assign(b, deserialize(readFileSync(file)))
  else {
    b.fit = () => deserialize(readFileSync(`${S}/lab/${FIT}fit_${key}.bin`))
    b.shape(marksOf(reading).tapes); writeFileSync(file, serialize({ body: b.body, light: b.light }))
  }
  lap('shape')
  b.garments = base.garments.filter((g: any) => !/glasses|hat/.test(g.id)); b.strands = { hair: base.hair, beard: base.beard }
  const scan = await b.paint(base.photo, `skin-${key}`); lap('paint')
  writeFileSync(`${S}/lab/${NAME}_${key}.pack`, await packScan(scan)); writeFileSync(`${S}/lab/${NAME}_${key}.bin`, serialize({ scan, marks: null })); lap('pack')
}
