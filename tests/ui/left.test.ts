import { describe, expect, it } from 'vitest'
import { timeLeft, timeShare } from '@/ui/measure/left'

describe('how long measuring still takes', () => {
  it('says nothing before it can know', () => {
    expect(timeLeft(2, 0.3)).toBeNull()
    expect(timeLeft(60, 0.12)).toBeNull()
  })
  it('counts down and never past the end', () => {
    let before = -1
    for (let done = 0; done <= 1.0001; done += 0.01) {
      expect(timeShare(done)).toBeGreaterThanOrEqual(before)
      before = timeShare(done)
    }
    expect(before).toBeCloseTo(1)
  })
  it('speaks in minutes', () => {
    expect(timeLeft(120, 0.42)).toBe('About 2 minutes left.')
    expect(timeLeft(60, 0.42)).toBe('About a minute left.')
    expect(timeLeft(100, 0.93)).toBe('Less than a minute left.')
  })
})
