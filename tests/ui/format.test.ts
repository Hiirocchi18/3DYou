import { describe, expect, it } from 'vitest'
import { bytesText, feetAndInches, heightText, lengthText, readHeight, savedText, timeText } from '@/ui/format'
import { colourName, named } from '@/ui/colours'
import { FACE_UNITS } from '@/body/sliders'
import { EXPRESSIONS, UNIT_GROUPS, unitLabel } from '@/studio/expressions'

describe('heights', () => {
  it('are written in both systems', () => {
    expect(heightText(1.724, 'metric')).toBe('172 cm')
    expect(heightText(1.7272, 'imperial')).toBe('5 ft 8 in')
    expect(feetAndInches(1.8285)).toEqual({ feet: 6, inches: 0 })
    expect(lengthText(0.838, 'imperial')).toBe('33 in')
    expect(lengthText(0.85, 'metric')).toBe('85 cm')
  })

  it.each([['172', 'metric', 1.72], ['172', 'imperial', 1.72], ['1,72', 'metric', 1.72], ['172 cm', 'imperial', 1.72], ["5'8", 'metric', 1.727], ['5 ft 8 in', 'metric', 1.727], ['5′8″', 'imperial', 1.727], ['68', 'imperial', 1.727], ['68 in', 'metric', 1.727], ['6 ft', 'metric', 1.829]] as const)('reads %s (%s)', (text, units, metres) => {
    expect(readHeight(text, units)).toBeCloseTo(metres, 2)
  })

  it.each(['', 'tall', '5 8 9', '-170'])('does not read "%s"', (text) => expect(readHeight(text, 'metric')).toBeNull())
})

it('writes sizes and times', () => {
  expect(bytesText(4200)).toBe('4 kB')
  expect(bytesText(3.21e6)).toBe('3.2 MB')
  expect(bytesText(124.4e6)).toBe('124 MB')
  expect(timeText(3.25)).toBe('0:03.2')
  expect(timeText(75)).toBe('1:15.0')
  expect(savedText(1e12, 1e12 + 20_000)).toBe('just now')
  expect(savedText(1e12, 1e12 + 5 * 60_000)).toBe('5 min ago')
})

it('gives every colour a name of its own', () => {
  expect(colourName('#ffffff')).toBe('White')
  expect(colourName('#22314a')).toBe('Navy')
  const names = named(['#1b1a1a', '#1d1e21', '#22314a']).map((c) => c.name)
  expect(new Set(names).size).toBe(3)
})

describe('faces', () => {
  it('uses only units that exist', () => {
    for (const { units } of EXPRESSIONS) for (const unit of Object.keys(units)) expect(FACE_UNITS).toContain(unit)
  })
  it('labels and groups every unit once', () => {
    expect(UNIT_GROUPS.flatMap((g) => g.units).sort()).toEqual([...FACE_UNITS].sort())
    const labels = FACE_UNITS.map(unitLabel)
    expect(new Set(labels).size).toBe(FACE_UNITS.length)
    expect(labels.join()).not.toContain('undefined')
  })
})
