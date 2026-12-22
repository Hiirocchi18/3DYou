/**
 * MakeHuman's "macro" space: how build, age and proportions combine into target weights. Written from the
 * target file names, which spell out the corner of the space each one belongs to.
 */

export interface Macros {
  /** 0 feminine .. 1 masculine frame. */
  frame: number
  /** 0.5 is 25 years, 1 is 90 years. Younger bodies are not part of this app. */
  age: number
  muscle: number
  weight: number
  height: number
  proportions: number
  bust: number
  firmness: number
  /** Blend of the three base faces, any positive numbers. */
  base: [number, number, number]
}

export const MACROS: Readonly<Macros> = { frame: 0.5, age: 0.5, muscle: 0.5, weight: 0.5, height: 0.5, proportions: 0.5, bust: 0.5, firmness: 0.5, base: [1, 1, 1] }

const FACES = ['african', 'asian', 'caucasian']

/** Weight of the low, middle and high corner for a control from 0 to 1. */
const corners = (x: number): [number, number, number] => {
  const low = Math.max(0, 1 - 2 * x)
  const high = Math.max(0, 2 * x - 1)
  return [low, 1 - low - high, high]
}

/** Calls add(target, weight) for every macro target with a non-zero weight. */
export function macroWeights(m: Macros, add: (target: string, weight: number) => void): void {
  const old = Math.min(1, Math.max(0, 2 * m.age - 1))
  const total = m.base[0] + m.base[1] + m.base[2] || 1
  const muscles = corners(m.muscle)
  const weights = corners(m.weight)
  const [short, , tall] = corners(m.height)
  const [uncommon, , ideal] = corners(m.proportions)
  const cups = corners(m.bust)
  const firm = corners(m.firmness)
  const put = (target: string, weight: number) => weight > 1e-6 && add(target, weight)
  for (const [gender, wg] of [['female', 1 - m.frame], ['male', m.frame]] as const) {
    for (const [age, wa] of [['young', 1 - old], ['old', old]] as const) {
      if (wg * wa <= 1e-6) continue
      FACES.forEach((face, i) => put(`macrodetails/${face}-${gender}-${age}`, (m.base[i] / total) * wg * wa))
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          const w = wg * wa * muscles[i] * weights[j]
          if (w <= 1e-6) continue
          const build = `${gender}-${age}-${['min', 'average', 'max'][i]}muscle-${['min', 'average', 'max'][j]}weight`
          put(`macrodetails/universal-${build}`, w)
          put(`macrodetails/height/${build}-minheight`, w * short)
          put(`macrodetails/height/${build}-maxheight`, w * tall)
          put(`macrodetails/proportions/${build}-uncommonproportions`, w * uncommon)
          put(`macrodetails/proportions/${build}-idealproportions`, w * ideal)
          if (gender === 'female')
            for (let c = 0; c < 3; c++) for (let f = 0; f < 3; f++) put(`breast/${build}-${['min', 'average', 'max'][c]}cup-${['min', 'average', 'max'][f]}firmness`, w * cups[c] * firm[f])
        }
      }
    }
  }
}

/** Every macro target name the app can ask for. Some have no file, which means they do nothing. */
export function macroTargets(): string[] {
  const names = new Set<string>()
  const steps = [0, 0.5, 1]
  const add = (name: string) => names.add(name)
  for (const frame of [0, 1])
    for (const age of [0.5, 1])
      for (const muscle of steps)
        for (const weight of steps) {
          for (const height of [0, 1]) macroWeights({ ...MACROS, frame, age, muscle, weight, height, proportions: height }, add)
          for (const bust of steps) for (const firmness of steps) macroWeights({ ...MACROS, frame, age, muscle, weight, bust, firmness }, add)
        }
  return [...names]
}
