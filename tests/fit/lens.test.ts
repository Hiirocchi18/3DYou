import { describe, expect, it } from 'vitest'
import type { Vec3 } from '@/core/vec'
import { lensOf, USUAL_LENS, usualLens } from '@/fit/lens'

/** Upwards, in the frame of a camera that looks down by an angle. */
const tilted = (angle: number): Vec3 => [0, Math.cos(angle), Math.sin(angle)]

/** Somebody who stands upright before a level camera, fitted as if the photo had been taken through the usual lens. */
function fitted(lens: number, below = 0.42) {
  // the shoes show the angle at which the camera really sees the ground, the wrong lens makes that a tilt of the floor
  const floor = Math.atan(below / lens) - Math.atan(below / USUAL_LENS)
  return { feet: [0, -below * 3, -USUAL_LENS * 3] as Vec3, floor: tilted(floor), person: tilted(0), lens: USUAL_LENS }
}

describe('the lens of a photo that does not name it', () => {
  it('stays the usual one when the person stands upright on the ground', () => {
    expect(lensOf(fitted(USUAL_LENS))).toBeCloseTo(USUAL_LENS, 1)
  })

  it('is a longer one when the ground leans away below somebody upright, and a shorter one when it leans towards the camera', () => {
    expect(lensOf(fitted(2.4))).toBeGreaterThan(1.5)
    expect(lensOf(fitted(2.4))).toBeLessThan(2.41)
    expect(lensOf(fitted(0.8))).toBeLessThan(1.05)
    expect(lensOf(fitted(0.8))).toBeGreaterThan(0.79)
  })

  it('takes away most of the wrong tilt', () => {
    for (const lens of [0.8, 1.8, 2.4, 3.5]) {
      const seen = Math.atan(0.42 / lens)
      const left = Math.abs(seen - Math.atan(0.42 / lensOf(fitted(lens))))
      expect(left).toBeLessThan(0.55 * Math.abs(seen - Math.atan(0.42 / USUAL_LENS)))
    }
  })

  it('does not take a person for upright who leans with the ground: then the camera is tilted', () => {
    const { feet, lens } = fitted(USUAL_LENS)
    expect(lensOf({ feet, lens, floor: tilted(-0.2), person: tilted(-0.2) })).toBeCloseTo(USUAL_LENS, 1)
  })
})

describe('the lens to expect', () => {
  it('is the usual one for somebody who fills the photo from head to toe', () => {
    expect(usualLens(0.85 / 1.75)).toBeCloseTo(USUAL_LENS, 1)
  })

  it('is a longer one for a portrait, so that the camera is not half a metre away', () => {
    // head and shoulders: 40 cm fill the photo
    const portrait = usualLens(2.5)
    expect(portrait).toBeGreaterThan(1.8)
    expect(portrait / 2.5).toBeGreaterThan(0.75)
    // and the camera is still nearer than for the whole body
    expect(portrait / 2.5).toBeLessThan(2)
    expect(usualLens(1.1)).toBeGreaterThan(usualLens(0.5))
    expect(usualLens(1.1)).toBeLessThan(portrait)
  })
})
