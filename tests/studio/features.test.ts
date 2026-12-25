import { describe, expect, it } from 'vitest'
import { newAvatar } from '@/avatar/spec'
import { SLIDERS } from '@/body/sliders'
import { shapeAtHome } from '@/studio/features'

const nose = SLIDERS.find((s) => s.group === 'nose')!.id
const legs = SLIDERS.find((s) => s.group === 'legs')!.id
const start = newAvatar()
const home = { ...start, body: { ...start.body, details: { [nose]: 0.2 } } }

describe('the way back of face and figure', () => {
  it('takes back only what lies on its own tab', () => {
    const now = { ...home, body: { macros: { ...home.body.macros, weight: 0.9 }, details: { [nose]: 0.7, [legs]: 0.5 } } }
    expect(shapeAtHome(now, home, 'face')).toEqual({ macros: now.body.macros, details: { [nose]: 0.2, [legs]: 0.5 } })
    expect(shapeAtHome(now, home, 'body')).toEqual({ macros: home.body.macros, details: { [nose]: 0.7 } })
  })
  it('is not offered when nothing moved, or moved back', () => {
    const now = { ...home, body: { ...home.body, details: { [legs]: 0, [nose]: 0.2 } } }
    expect(shapeAtHome(now, home, 'face')).toBe(now.body)
    expect(shapeAtHome(now, home, 'body')).toBe(now.body)
  })
})
