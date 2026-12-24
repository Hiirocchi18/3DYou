/** chains.ts : the lines over the lips of the average body, height and depth in mm against the middle */
import { averageShape } from '@/body/BodyModel'
import { loadBody } from './lib'
import * as mouth from '@/fit/mouth'
const model = await loadBody(), p = model.shape(averageShape()), { columns } = (mouth as any).lipsOf(model)
columns.forEach((c: any, i: number) => console.log(i, 'x', (c.x * 1000).toFixed(1).padStart(6), 'upper', c.upper.map((v: number) => `${(p[v * 3 + 1] * 1000 - 1486.5).toFixed(1)}/${(p[v * 3 + 2] * 1000 - 146).toFixed(1)}`.padStart(11)).join(''), ' lower', c.lower.map((v: number) => `${(p[v * 3 + 1] * 1000 - 1486.5).toFixed(1)}/${(p[v * 3 + 2] * 1000 - 146).toFixed(1)}`.padStart(11)).join('')))
