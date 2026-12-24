import { readFileSync } from 'node:fs'
import { readPack } from '@/core/pack'
import { averageShape } from '@/body/BodyModel'
import { fitBody } from '@/fit/body'
import { placeOf } from '@/fit/human'
import { loadBody, loadReading, S } from './lib'
const model = await loadBody()
for (const key of process.argv.slice(2)) {
  const reading = await loadReading(key)
  ;(globalThis as any).trace = (state: any, n: any) => {
    const f = (p: string) => { const a = placeOf(state, p), h = placeOf(state, 'pelvis'); return a.map((v: number, c: number) => ((v - h[c]) * 100).toFixed(0)).join(',') }
    console.log(key, n, ['upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r', 'middle_01_r'].map((p) => `${p} ${f(p)}`).join(' | '))
  }
  const start = averageShape(); start.macros.age = 0.55
  fitBody(model, reading, { start, frameSpread: 0.3, height: null })
}
