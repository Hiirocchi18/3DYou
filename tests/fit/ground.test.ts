import { describe, expect, it } from 'vitest'
import { add, dot, unit, type Vec3 } from '@/core/vec'
import { groundOf, levelFloor, lowest } from '@/fit/ground'

/** Corners of a sole that lies flat at a place in front of the camera, 1.4 m below it. */
const sole = ([x, y, z]: Vec3) => [[-0.04, 0.1], [0.04, 0.1], [-0.04, -0.16], [0.04, -0.16]].flatMap(([a, b]) => [x + a, y - 1.4, z - 3 + b])
const height = (points: number[], up: Vec3, move: Vec3) => dot(up, add(lowest(points, up), move))

describe('the floor below a person', () => {
  it('runs through both soles when one seems to hang in the air', () => {
    const up = groundOf([0.02, 1, 0.05])
    const soles = { l: sole([0.12, 0.03, 0.1]), r: sole([-0.12, 0, -0.1]) }
    const { up: now, move, apart } = levelFloor(up, soles)
    expect(apart).toBe(0)
    expect(Math.abs(height(soles.l, now, move.l) - height(soles.r, now, move.r))).toBeLessThan(0.001)
    // nothing moves far, and only along the line of sight
    expect(dot(now, up)).toBeGreaterThan(Math.cos(0.09))
    for (const side of ['l', 'r'] as const) {
      expect(Math.hypot(...move[side])).toBeLessThan(0.08)
      expect(Math.abs(dot(unit(move[side]), unit(lowest(soles[side], now))))).toBeGreaterThan(0.999)
    }
  })

  it('stays where it is when both feet stand on it already, or when one of them is really raised', () => {
    const up: Vec3 = [0, 1, 0]
    const flat = levelFloor(up, { l: sole([0.12, 0, 0]), r: sole([-0.12, 0, 0]) })
    expect(flat.up).toEqual([0, 1, 0])
    expect(flat.move.l.concat(flat.move.r).every((v) => Math.abs(v) < 1e-12)).toBe(true)
    const kick = levelFloor(up, { l: sole([0.12, 0.35, -0.2]), r: sole([-0.12, 0, 0]) })
    expect(kick.up[1]).toBeCloseTo(1, 6)
    expect(kick.apart).toBeCloseTo(0.35, 6)
  })

  it('takes half of a sideways lean for the camera, and stands people up who lie', () => {
    expect(groundOf([0.2, 1, 0])[0] / groundOf([0.2, 1, 0])[1]).toBeCloseTo(0.1, 6)
    expect(groundOf([0, 1, 0.2])[2]).toBeGreaterThan(groundOf([0, 1, 0.2], 0)[2])
    const lying = unit([1, 0.1, 0] as Vec3)
    expect(groundOf(lying)).toEqual(lying)
  })
})
