/**
 * Dark cloth shows little of its dye and much of the light. When the colour of a warm lamp is taken out of black wool, the
 * wool turns petrol blue. Dark cloth can be no more colourful than the photo shows it. Many photos also have their blacks
 * tinted by a filter: a faint tint of black is not the dye either, and strong light would make a teal coat of it.
 */
import { linearToLab } from '@/core/image'
import { smoothstep } from '@/core/linalg'
import { blur, type Look } from './look'

/** Lightness (Lab) from which on cloth is bright enough to show its dye, and that below which it is not. */
const BRIGHT = 24
const DARK = 14
/** Strength of colour (Lab) of dark cloth up to which it is a tint of the photo, and from which on it is a dye. */
const TINT = 4
const DYE = 9
/** Navy is the usual colour of dark clothes, while filters turn blacks green, teal or brown: half as much blue is a dye. */
const NAVY = 0.45
/** The same where another dark garment tells how the photo tints its blacks: what differs from that is a dye. */
const LIKE = [2, 4.5]
/** Fewest dark cells of a garment that tell its tint. */
const ENOUGH = 800
/** Cells over which colours are averaged: threads and noise do not count. */
const AROUND = 5
const FLOOR = 0.0015

/** Parts of a colour in logs: how bright, and which way it leans. */
const parts = (c: number[]) => {
  const logs = c.map((v) => Math.log(Math.max(0, v) + FLOOR))
  const mean = (logs[0] + logs[1] + logs[2]) / 3
  return logs.map((v) => v - mean)
}

type Part = Pick<Look, 'roll' | 'known' | 'label' | 'own' | 'lit' | 'lab'>

/** Tint (two colours of Lab) of the dark cloth of a garment, or null where it has too little of that. */
export function tintOf(looks: Pick<Part, 'known' | 'label' | 'own' | 'lab'>[], garment: number): [number, number] | null {
  const sum = [0, 0, 0]
  let n = 0
  for (const { known, label, own, lab } of looks)
    for (let i = 0; i < known.length; i++) {
      if (!known[i] || label[i] !== garment || lab[i * 3] > BRIGHT) continue
      for (let k = 0; k < 3; k++) sum[k] += own[i * 3 + k]
      n++
    }
  if (n < ENOUGH) return null
  const [, a, b] = linearToLab(sum[0] / n, sum[1] / n, sum[2] / n)
  return [a, b]
}

/** Takes from the own colour of dark cells of a garment what only the light brought in, and gives it back to the light. `black` is the tint of another dark garment. */
export function soberDark({ roll: { columns: W, rows: H }, known, label, own, lit, lab }: Part, garment: number, black: [number, number] | null = null): void {
  if (known.length < 2) return
  const mine = Float32Array.from(known, (k, i) => (k && label[i] === garment ? 1 : 0))
  if (!mine.includes(1)) return
  const amount = blur(mine, W, H, AROUND)
  const mean = (value: (o: number) => number) => [0, 1, 2].map((k) => blur(mine.map((m, i) => (m ? value(i * 3 + k) : 0)), W, H, AROUND))
  const [dye, photo] = [mean((o) => own[o]), mean((o) => own[o] * lit[o])]
  for (let i = 0; i < mine.length; i++) {
    if (!mine[i] || amount[i] < 1e-4) continue
    const [a, b] = [dye, photo].map((map) => map.map((m) => m[i] / amount[i]))
    const [bright, red, yellow] = linearToLab(a[0], a[1], a[2])
    const dark = 1 - smoothstep(DARK, BRIGHT, bright)
    if (dark <= 0) continue
    const [leans, shown] = [parts(a), parts(b)]
    const [much, least] = [Math.hypot(...leans), Math.hypot(...shown)]
    if (much < 0.05) continue
    const navy = smoothstep(-1.5, -3.5, yellow) * smoothstep(-3.5, -1.5, red)
    const share = dark * Math.max(1 - least / much, Math.min(1 - smoothstep(TINT, DYE, Math.hypot(red, yellow) / (1 - NAVY * navy)), black ? 1 - smoothstep(LIKE[0], LIKE[1], Math.hypot(red - black[0], yellow - black[1])) : 1))
    if (share <= 0) continue
    for (let k = 0; k < 3; k++) {
      const factor = Math.exp(-share * leans[k])
      own[i * 3 + k] *= factor
      lit[i * 3 + k] /= factor
    }
    lab.set(linearToLab(own[i * 3], own[i * 3 + 1], own[i * 3 + 2]), i * 3)
  }
}
