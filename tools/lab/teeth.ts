/** teeth.ts keys... : what readMouth sees */
import { settleLips } from '@/fit/lips'
import { readMouth } from '@/photo/teeth'
import { loadReading } from './lib'
import { raw } from './stage'
for (const key of process.argv.slice(2)) {
  const r = (await loadReading(key)) as any, image = raw(key), detail = { x: 0, y: 0, scale: 1, image } as any, t = Date.now(), m = readMouth(settleLips(r.face, detail), detail)
  console.log(key, m ? `gap ${m.gap.toFixed(1)} upper ${m.upper.toFixed(1)} lower ${m.lower.toFixed(1)} teeth ${m.teeth?.map((v) => v.toFixed(3))} dark ${m.dark?.map((v) => v.toFixed(3))}` : 'closed', Date.now() - t, 'ms')
}
