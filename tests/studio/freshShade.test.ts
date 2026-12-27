import { expect, it } from 'vitest'
import { BONE } from '@/body/skeleton'
import { FreshShade } from '@/studio/freshShade'

const bones = (hand: number) => {
  const m = new Float32Array(56 * 16)
  m[BONE.hand_l * 16 + 12] = hand
  return m
}
const seconds = (shade: FreshShade, time: number, hand: number) => Array.from({ length: Math.round(time * 30) }, () => shade.due(1 / 30, bones(hand))).filter(Boolean).length

it('asks for the shade once a movement has left the pose before it', () => {
  const shade = new FreshShade()
  shade.begin()
  expect(seconds(shade, 0.4, 0)).toBe(0)
  expect(seconds(shade, 1, 0)).toBe(1)
})

it('asks again when the hands are elsewhere, and not all the time', () => {
  const shade = new FreshShade()
  shade.begin()
  seconds(shade, 1, 0)
  expect(seconds(shade, 10, 0.02)).toBe(0)
  expect(seconds(shade, 1, 0.5)).toBe(1)
  expect(seconds(shade, 1, 0.9)).toBe(0)
  expect(seconds(shade, 2, 0.9)).toBe(1)
})
